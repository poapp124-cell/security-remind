import { getDb } from "@/lib/db";
import {
  enrichNewsArticles,
  type NewsEnrichmentInput,
} from "@/lib/gemini-news";

type Database = ReturnType<typeof getDb>;

export const MAX_REPROCESS_ARTICLES = 20;

export async function applyNewsRetention(db: Database) {
  const expired = await db`
    DELETE FROM news_articles
    WHERE (
      importance_score >= 85
      AND COALESCE(published_at, created_at) < NOW() - INTERVAL '365 days'
    ) OR (
      COALESCE(importance_score, 0) < 85
      AND COALESCE(published_at, created_at) < NOW() - INTERVAL '7 days'
    )
    RETURNING id
  `;

  const overLimit = await db`
    WITH ranked AS (
      SELECT id,
             ROW_NUMBER() OVER (
               ORDER BY COALESCE(published_at, created_at) DESC, id DESC
             ) AS position
      FROM news_articles
      WHERE importance_score >= 85
    )
    DELETE FROM news_articles AS article
    USING ranked
    WHERE article.id = ranked.id
      AND ranked.position > 200
    RETURNING article.id
  `;

  return expired.length + overLimit.length;
}

export async function reprocessNewsArticles(db: Database, apiKey: string) {
  const pending = await db`
    SELECT id, region, title, summary, detail_content AS "detailContent"
    FROM news_articles
    WHERE importance_reason IS NULL
       OR importance_score IS NULL
       OR (
         region = 'GLOBAL'
         AND title !~ '[ぁ-んァ-ン一-龯]'
       )
    ORDER BY
      CASE
        WHEN importance_reason IS NULL OR importance_score IS NULL THEN 0
        ELSE 1
      END,
      created_at DESC
    LIMIT ${MAX_REPROCESS_ARTICLES}
  `;
  const enrichmentInputs = pending as NewsEnrichmentInput[];
  const enrichment = await enrichNewsArticles(enrichmentInputs, apiKey);

  const pendingById = new Map(enrichmentInputs.map((article) => [article.id, article]));
  const updates = enrichment.processed.map((result) => {
    const original = pendingById.get(result.id);
    const isGlobal = original?.region === "GLOBAL";
    const translatedDetail =
      isGlobal && original && result.translatedDetail
        ? `${result.translatedDetail}\n\n原文タイトル: ${original.title}`
        : null;

    return {
      id: result.id,
      importance_score: result.importanceScore,
      importance_reason: result.importanceReason,
      title: isGlobal ? result.translatedTitle : null,
      summary:
        isGlobal && original && original.summary !== null
          ? result.translatedSummary || original.summary
          : null,
      detail_content: translatedDetail,
    };
  });

  if (updates.length === 0) {
    return { processed: 0, errors: enrichment.errors };
  }

  const saved = await db`
    UPDATE news_articles AS article
    SET importance_score = enrichment.importance_score,
        importance_reason = enrichment.importance_reason,
        title = COALESCE(enrichment.title, article.title),
        summary = COALESCE(enrichment.summary, article.summary),
        detail_content = COALESCE(enrichment.detail_content, article.detail_content)
    FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS enrichment(
      id INTEGER,
      importance_score INTEGER,
      importance_reason TEXT,
      title TEXT,
      summary TEXT,
      detail_content TEXT
    )
    WHERE article.id = enrichment.id
    RETURNING article.id
  `;

  return { processed: saved.length, errors: enrichment.errors };
}
