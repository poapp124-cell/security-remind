import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import {
  ARCHIVE_IMPORTANCE_THRESHOLD,
  GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD,
} from "@/lib/news-importance";
import {
  applyNewsRetention,
  reprocessNewsArticles,
} from "@/lib/news-maintenance";
import { notifyPendingImportantNews } from "@/lib/news-line-notify";
import {
  getNotificationPreferences,
  saveNotificationPreferences,
} from "@/lib/notification-preferences";

export async function GET() {
  try {
    const db = getDb();
    const [[stats], notifications] = await Promise.all([
      db`
        SELECT COUNT(*)::INTEGER AS "totalArticles",
               COUNT(*) FILTER (
                 WHERE importance_score >= CASE
                   WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
                   ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
                 END
               )::INTEGER AS "archiveArticles"
        FROM news_articles
      `,
      getNotificationPreferences(db),
    ]);

    return Response.json({ ...stats, notifications });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "JSON形式のリクエストが必要です。" }, { status: 400 });
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("action" in body) ||
    (body.action !== "cleanup" &&
      body.action !== "reprocess" &&
      body.action !== "notifications")
  ) {
    return Response.json({ error: "実行するメンテナンス処理を指定してください。" }, { status: 400 });
  }

  if (body.action === "notifications") {
    if (
      !("importantNewsEnabled" in body) ||
      typeof body.importantNewsEnabled !== "boolean" ||
      !("dailyReminderEnabled" in body) ||
      typeof body.dailyReminderEnabled !== "boolean"
    ) {
      return Response.json({ error: "通知設定の値を確認してください。" }, { status: 400 });
    }

    try {
      const notifications = await saveNotificationPreferences(getDb(), {
        importantNewsEnabled: body.importantNewsEnabled,
        dailyReminderEnabled: body.dailyReminderEnabled,
      });
      return Response.json({ notifications });
    } catch (error) {
      return apiError(error);
    }
  }

  try {
    const db = getDb();
    if (body.action === "cleanup") {
      const deleted = await applyNewsRetention(db);
      return Response.json({ deleted });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return Response.json(
        { error: "GEMINI_API_KEYが設定されていないため再処理できません。" },
        { status: 503 },
      );
    }

    const result = await reprocessNewsArticles(db, apiKey);
    const lineNotifications = await notifyPendingImportantNews(db);
    return Response.json({
      ...result,
      lineNotified: lineNotifications.notified,
      errors: [...result.errors, ...lineNotifications.errors],
    });
  } catch (error) {
    return apiError(error);
  }
}
