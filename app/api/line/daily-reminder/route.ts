import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { sendLinePushMessage } from "@/lib/line-notify";
import { getNotificationPreferences } from "@/lib/notification-preferences";

function getTokyoDate() {
  const parts = new Map(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  const year = parts.get("year");
  const month = parts.get("month");
  const day = parts.get("day");

  if (!year || !month || !day) {
    throw new Error("日本時間の日付を取得できませんでした。");
  }

  return `${year}-${month}-${day}`;
}

function validateCronRequest(request: Request) {
  const secret = process.env.CRON_SECRET;
  return !secret || request.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!validateCronRequest(request)) {
    return Response.json({ error: "認証されていないCronリクエストです。" }, { status: 401 });
  }

  try {
    const db = getDb();
    const preferences = await getNotificationPreferences(db);
    if (!preferences.dailyReminderEnabled) {
      return Response.json({ sent: false, skipped: true, reason: "通知は設定画面でOFFです。" });
    }

    const tokyoDate = getTokyoDate();
    const [newsStats] = await db`
      SELECT COUNT(*) FILTER (
        WHERE is_read IS NOT TRUE
          AND COALESCE(published_at, created_at)
            >= (${tokyoDate}::DATE::TIMESTAMP AT TIME ZONE 'Asia/Tokyo')
          AND COALESCE(published_at, created_at)
            < ((${tokyoDate}::DATE + 1)::TIMESTAMP AT TIME ZONE 'Asia/Tokyo')
      )::INTEGER AS "unreadNewsCount"
      FROM news_articles
    `;
    const featuredNews = await db`
      SELECT region, title, importance_score AS "importanceScore"
      FROM news_articles
      WHERE importance_score >= 85
      ORDER BY importance_score DESC,
               COALESCE(published_at, created_at) DESC,
               id DESC
      LIMIT 3
    `;
    const [reminderStats] = await db`
      SELECT COUNT(*)::INTEGER AS "openReminderCount"
      FROM reminders
      WHERE is_completed IS NOT TRUE
    `;
    const tasks = await db`
      SELECT title
      FROM reminders
      WHERE is_completed IS NOT TRUE
      ORDER BY remind_at ASC, created_at ASC
      LIMIT 10
    `;

    const message = [
      "今日もセキュリティニュースと学習メモを確認しよう！",
      "",
      `本日の未読ニュース: ${newsStats.unreadNewsCount}件`,
      "",
      "注目ニュース:",
      ...(featuredNews.length > 0
        ? featuredNews.map(
            (article, index) =>
              `${index + 1}. [${article.importanceScore} / ${article.region}] ${Array.from(article.title).slice(0, 250).join("")}`,
          )
        : ["- 注目ニュースはありません。"]),
      "",
      `未完了の学習メモ: ${reminderStats.openReminderCount}件`,
      ...(tasks.length > 0
        ? tasks.map((task) => `- ${Array.from(task.title).slice(0, 300).join("")}`)
        : ["- タスクはありません。"]),
      ...(reminderStats.openReminderCount > tasks.length
        ? [`…ほか${reminderStats.openReminderCount - tasks.length}件`]
        : []),
    ].join("\n");
    const result = await sendLinePushMessage(message);

    if (!result.sent) {
      return Response.json(
        {
          sent: false,
          error: result.error,
          unreadNewsCount: newsStats.unreadNewsCount,
          openReminderCount: reminderStats.openReminderCount,
        },
        { status: 503 },
      );
    }

    return Response.json({
      sent: true,
      unreadNewsCount: newsStats.unreadNewsCount,
      featuredNewsCount: featuredNews.length,
      openReminderCount: reminderStats.openReminderCount,
    });
  } catch (error) {
    return apiError(error);
  }
}
