import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { sendLinePushMessage } from "@/lib/line-notify";
import { getNotificationPreferences } from "@/lib/notification-preferences";
import {
  ARCHIVE_IMPORTANCE_THRESHOLD,
  GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD,
} from "@/lib/news-importance";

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

    const dueSchedules = await db`
      WITH local_clock AS (
        SELECT NOW() AT TIME ZONE 'Asia/Tokyo' AS local_now
      ),
      scheduled AS (
        SELECT schedule.id,
               schedule.time_jst,
               CASE
                 WHEN schedule.time_jst > local_clock.local_now::TIME
                   THEN local_clock.local_now::DATE - 1 + schedule.time_jst
                 ELSE local_clock.local_now::DATE + schedule.time_jst
               END AS scheduled_at
        FROM reminder_schedules AS schedule
        CROSS JOIN local_clock
        WHERE schedule.enabled = TRUE
      ),
      due AS (
        SELECT scheduled.id, scheduled.time_jst, scheduled_at::DATE AS schedule_date
        FROM scheduled
        CROSS JOIN local_clock
        WHERE scheduled_at <= local_clock.local_now
          AND scheduled_at > local_clock.local_now - INTERVAL '120 minutes'
      )
      UPDATE reminder_schedules AS schedule
      SET claimed_date = due.schedule_date,
          updated_at = NOW()
      FROM due
      WHERE schedule.id = due.id
        AND schedule.last_sent_date IS DISTINCT FROM due.schedule_date
        AND schedule.claimed_date IS DISTINCT FROM due.schedule_date
      RETURNING schedule.id,
                TO_CHAR(schedule.time_jst, 'HH24:MI') AS "timeJst",
                schedule.claimed_date AS "scheduleDate"
    `;

    if (dueSchedules.length === 0) {
      return Response.json({
        sent: false,
        skipped: true,
        reason: "現在の時刻に送信対象のリマインド時間はありません。",
      });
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
      SELECT id, region, title, source_url AS "sourceUrl",
             importance_score AS "importanceScore"
      FROM news_articles
      WHERE published_at >= NOW() - INTERVAL '24 hours'
         OR created_at >= NOW() - INTERVAL '24 hours'
      ORDER BY importance_score DESC NULLS LAST,
               GREATEST(COALESCE(published_at, created_at), created_at) DESC,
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

    const errors: string[] = [];
    let sent = 0;
    const selectedRecommendationIds: number[] = [];
    for (const schedule of dueSchedules) {
      const excludedIds = [
        ...featuredNews.map((article) => Number(article.id)),
        ...selectedRecommendationIds,
      ];
      const excludedIdsLiteral = `{${excludedIds.join(",")}}`;
      const [recommendedArticle] = await db`
        WITH candidate AS (
          SELECT id
          FROM news_articles
          WHERE NOT (id = ANY(${excludedIdsLiteral}::INTEGER[]))
            AND (
              (
                recommended_at IS NULL
                AND (
                  importance_score >= 70
                  OR importance_score >= CASE
                    WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
                    ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
                  END
                )
                AND (
                  published_at >= NOW() - INTERVAL '30 days'
                  OR created_at >= NOW() - INTERVAL '30 days'
                )
              )
              OR is_read IS NOT TRUE
            )
            AND (
              recommendation_claimed_at IS NULL
              OR recommendation_claimed_at < NOW() - INTERVAL '15 minutes'
            )
          ORDER BY
            CASE
              WHEN recommended_at IS NULL
               AND (
                 importance_score >= 70
                 OR importance_score >= CASE
                   WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
                   ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
                 END
               )
               AND (
                 published_at >= NOW() - INTERVAL '30 days'
                 OR created_at >= NOW() - INTERVAL '30 days'
               )
              THEN 0
              ELSE 1
            END,
            CASE WHEN is_read IS NOT TRUE THEN 0 ELSE 1 END,
            importance_score DESC NULLS LAST,
            GREATEST(COALESCE(published_at, created_at), created_at) DESC,
            id DESC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE news_articles AS article
        SET recommendation_claimed_at = NOW()
        FROM candidate
        WHERE article.id = candidate.id
        RETURNING article.id, article.region, article.title,
                  article.source_name AS "sourceName",
                  article.source_url AS "sourceUrl",
                  article.importance_score AS "importanceScore"
      `;
      if (recommendedArticle) {
        selectedRecommendationIds.push(Number(recommendedArticle.id));
      }

      const message = [
        "今日もセキュリティニュースと学習メモを確認しよう！",
        "",
        `本日の未読ニュース: ${newsStats.unreadNewsCount}件`,
        "",
        "直近24時間以内の注目ニュース:",
        ...(featuredNews.length > 0
          ? featuredNews.map(
              (article, index) =>
                `${index + 1}. [${article.importanceScore ?? "未採点"} / ${article.region}] ${Array.from(article.title).slice(0, 180).join("")}\n${Array.from(article.sourceUrl).slice(0, 250).join("")}`,
            )
          : ["直近24時間以内に新しいニュースはありません。"]),
        "",
        "今日のおすすめ記事:",
        ...(recommendedArticle
          ? [
              `[${recommendedArticle.importanceScore ?? "未採点"} / ${recommendedArticle.region}] ${Array.from(recommendedArticle.title).slice(0, 200).join("")}`,
              Array.from(recommendedArticle.sourceUrl).slice(0, 250).join(""),
            ]
          : ["おすすめできる未読記事はありません。"]),
        "",
        `未完了の学習メモ: ${reminderStats.openReminderCount}件`,
        ...(tasks.length > 0
          ? tasks.map((task) => `- ${Array.from(task.title).slice(0, 220).join("")}`)
          : ["- タスクはありません。"]),
        ...(reminderStats.openReminderCount > tasks.length
          ? [`…ほか${reminderStats.openReminderCount - tasks.length}件`]
          : []),
      ].join("\n");

      const result = await sendLinePushMessage(message);
      if (!result.sent) {
        errors.push(`${schedule.timeJst}: ${result.error ?? "LINE通知に失敗しました。"}`);
        await db`
          UPDATE reminder_schedules
          SET claimed_date = NULL, updated_at = NOW()
          WHERE id = ${schedule.id}
            AND claimed_date = ${schedule.scheduleDate}::DATE
        `;
        if (recommendedArticle) {
          await db`
            UPDATE news_articles
            SET recommendation_claimed_at = NULL
            WHERE id = ${recommendedArticle.id}
          `;
        }
        continue;
      }

      await db`
        UPDATE reminder_schedules
        SET last_sent_date = ${schedule.scheduleDate}::DATE,
            updated_at = NOW()
        WHERE id = ${schedule.id}
          AND claimed_date = ${schedule.scheduleDate}::DATE
      `;
      if (recommendedArticle) {
        await db`
          UPDATE news_articles
          SET recommended_at = NOW(),
              recommendation_claimed_at = NULL
          WHERE id = ${recommendedArticle.id}
            AND recommendation_claimed_at IS NOT NULL
        `;
      }
      sent += 1;
    }

    return Response.json({
      sent: sent > 0,
      sentSchedules: dueSchedules
        .filter((schedule) => !errors.some((error) => error.startsWith(`${schedule.timeJst}:`)))
        .map((schedule) => schedule.timeJst),
      unreadNewsCount: newsStats.unreadNewsCount,
      featuredNewsCount: featuredNews.length,
      openReminderCount: reminderStats.openReminderCount,
      ...(errors.length > 0 ? { errors } : {}),
    }, { status: errors.length > 0 ? 503 : 200 });
  } catch (error) {
    return apiError(error);
  }
}
