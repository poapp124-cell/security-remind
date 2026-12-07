import { getDb } from "@/lib/db";
import {
  enrichNewsArticles,
  type NewsEnrichmentInput,
} from "@/lib/gemini-news";
import {
  ARCHIVE_IMPORTANCE_THRESHOLD,
  GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD,
} from "@/lib/news-importance";

type Database = ReturnType<typeof getDb>;

export const MAX_REPROCESS_ARTICLES = 20;

export async function applyNewsRetention(db: Database) {
  const expired = await db`
    DELETE FROM news_articles
    WHERE (
      COALESCE(importance_score, 0) >= CASE
        WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
        ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
      END
      AND COALESCE(published_at, created_at) < NOW() - INTERVAL '365 days'
    ) OR (
      COALESCE(importance_score, 0) < CASE
        WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
        ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
      END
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
      WHERE importance_score >= CASE
        WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
        ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
      END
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
       OR (
         ai_summary IS NULL
         AND COALESCE(importance_score, 0) >= CASE
           WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
           ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
         END
       )
    ORDER BY
      CASE WHEN importance_reason IS NULL OR importance_score IS NULL THEN 0 ELSE 1 END,
      created_at DESC
    LIMIT ${MAX_REPROCESS_ARTICLES}
  `;
  const enrichmentInputs = pending as NewsEnrichmentInput[];
  const enrichment = await enrichNewsArticles(enrichmentInputs, apiKey);

  const pendingById = new Map(enrichmentInputs.map((article) => [article.id, article]));
  const updates = enrichment.processed.map((result) => {
    const original = pendingById.get(result.id);
    const isGlobal = original?.region === "GLOBAL";

    return {
      id: result.id,
      importance_score: result.importanceScore,
      importance_reason: result.importanceReason,
      title: isGlobal ? result.translatedTitle : null,
      ai_summary: result.aiSummary,
      glossary: result.glossary,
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
        ai_summary = COALESCE(enrichment.ai_summary, article.ai_summary),
        glossary = CASE
          WHEN enrichment.ai_summary IS NOT NULL THEN enrichment.glossary
          ELSE article.glossary
        END
    FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS enrichment(
      id INTEGER,
      importance_score INTEGER,
      importance_reason TEXT,
      title TEXT,
      ai_summary TEXT,
      glossary JSONB
    )
    WHERE article.id = enrichment.id
    RETURNING article.id
  `;

  return { processed: saved.length, errors: enrichment.errors };
}
