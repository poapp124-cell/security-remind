import { getDb } from "@/lib/db";
import {
  isLineNotifyConfigured,
  sendLinePushMessage,
} from "@/lib/line-notify";
import { getNotificationPreferences } from "@/lib/notification-preferences";

type Database = ReturnType<typeof getDb>;

type PendingLineArticle = {
  id: number;
  region: string;
  title: string;
  importanceScore: number;
  importanceReason: string | null;
  sourceUrl: string;
};

type LineNotificationError = { source: string; message: string };

function limitText(value: string, limit: number) {
  return Array.from(value).slice(0, limit).join("");
}

function formatArticle(article: PendingLineArticle) {
  return [
    "【重要ニュース】",
    `区分: ${article.region}`,
    `重要度: ${article.importanceScore}`,
    `タイトル: ${limitText(article.title, 300)}`,
    `重要度理由: ${limitText(article.importanceReason ?? "未設定", 300)}`,
    `元記事URL: ${limitText(article.sourceUrl, 1_500)}`,
  ].join("\n");
}

function groupArticles(articles: PendingLineArticle[]) {
  const groups: { articles: PendingLineArticle[]; text: string }[] = [];
  let currentArticles: PendingLineArticle[] = [];
  let currentText = "";

  for (const article of articles) {
    const formatted = formatArticle(article);
    const nextText = currentText ? `${currentText}\n\n---\n\n${formatted}` : formatted;
    if (currentArticles.length > 0 && nextText.length > 4_500) {
      groups.push({ articles: currentArticles, text: currentText });
      currentArticles = [];
      currentText = formatted;
    } else {
      currentText = nextText;
    }
    currentArticles.push(article);
  }

  if (currentArticles.length > 0) {
    groups.push({ articles: currentArticles, text: currentText });
  }

  return groups;
}

async function updateNotificationState(
  db: Database,
  articles: PendingLineArticle[],
  sent: boolean,
) {
  const articleIds = JSON.stringify(articles.map(({ id }) => ({ id })));
  if (sent) {
    await db`
      UPDATE news_articles AS article
      SET line_notified_at = NOW(),
          line_notification_claimed_at = NULL
      FROM jsonb_to_recordset(${articleIds}::jsonb) AS claims(id INTEGER)
      WHERE article.id = claims.id
        AND article.line_notified_at IS NULL
    `;
    return;
  }

  await db`
    UPDATE news_articles AS article
    SET line_notification_claimed_at = NULL
    FROM jsonb_to_recordset(${articleIds}::jsonb) AS claims(id INTEGER)
    WHERE article.id = claims.id
      AND article.line_notified_at IS NULL
  `;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message.slice(0, 200) : "不明なエラー";
}

export async function notifyPendingImportantNews(db: Database) {
  const errors: LineNotificationError[] = [];
  try {
    const preferences = await getNotificationPreferences(db);
    if (!preferences.importantNewsEnabled) return { notified: 0, errors };
  } catch (error) {
    return {
      notified: 0,
      errors: [{
        source: "LINE",
        message: `重要速報の通知設定を読み込めませんでした: ${errorText(error)}`,
      }],
    };
  }

  if (!isLineNotifyConfigured()) {
    try {
      const [pending] = await db`
        SELECT COUNT(*)::INTEGER AS count
        FROM news_articles
        WHERE importance_score >= 90
          AND line_notified_at IS NULL
      `;

      if (Number(pending.count) === 0) return { notified: 0, errors };
    } catch (error) {
      return {
        notified: 0,
        errors: [{
          source: "LINE",
          message: `通知候補を確認できませんでした: ${errorText(error)}`,
        }],
      };
    }

    return {
      notified: 0,
      errors: [{
        source: "LINE",
        message: "LINE_CHANNEL_ACCESS_TOKENとLINE_USER_IDが設定されていません。",
      }],
    };
  }

  let articles: PendingLineArticle[];
  try {
    articles = (await db`
      WITH candidates AS (
        SELECT id
        FROM news_articles
        WHERE importance_score >= 90
          AND line_notified_at IS NULL
          AND (
            line_notification_claimed_at IS NULL
            OR line_notification_claimed_at < NOW() - INTERVAL '10 minutes'
          )
        ORDER BY COALESCE(published_at, created_at) DESC, id DESC
        LIMIT 20
        FOR UPDATE SKIP LOCKED
      )
      UPDATE news_articles AS article
      SET line_notification_claimed_at = NOW()
      FROM candidates
      WHERE article.id = candidates.id
      RETURNING article.id, article.region, article.title,
                article.importance_score AS "importanceScore",
                article.importance_reason AS "importanceReason",
                article.source_url AS "sourceUrl"
    `) as PendingLineArticle[];
  } catch (error) {
    return {
      notified: 0,
      errors: [{ source: "LINE", message: `通知候補を取得できませんでした: ${errorText(error)}` }],
    };
  }

  let notified = 0;
  for (const group of groupArticles(articles)) {
    const result = await sendLinePushMessage(group.text);
    try {
      await updateNotificationState(db, group.articles, result.sent);
      if (result.sent) {
        notified += group.articles.length;
      } else {
        errors.push({ source: "LINE", message: result.error ?? "LINE通知に失敗しました。" });
      }
    } catch (error) {
      errors.push({
        source: "LINE",
        message: result.sent
          ? `通知済み状態を保存できませんでした（重複送信の可能性があります）: ${errorText(error)}`
          : `${result.error ?? "LINE通知に失敗しました。"} 再試行状態を保存できませんでした: ${errorText(error)}`,
      });
    }
  }

  return { notified, errors };
}
