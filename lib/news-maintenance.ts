import { getDb } from "@/lib/db";
import {
  enrichNewsArticles,
  summarizeArchiveArticles,
  type NewsEnrichmentInput,
} from "@/lib/gemini-news";
import {
  ARCHIVE_IMPORTANCE_THRESHOLD,
  GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD,
  isImportantArchiveArticle,
} from "@/lib/news-importance";

type Database = ReturnType<typeof getDb>;
type PendingNewsArticle = NewsEnrichmentInput & {
  importanceScore: number | null;
  aiSummary: string | null;
};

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
    SELECT id, region, title, summary, detail_content AS "detailContent",
           importance_score AS "importanceScore",
           ai_summary AS "aiSummary"
    FROM news_articles
    WHERE (
        ai_summary IS NULL
        AND COALESCE(importance_score, 0) >= CASE
          WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
          ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
        END
      )
       OR importance_reason IS NULL
       OR importance_score IS NULL
       OR (
         region = 'GLOBAL'
         AND title !~ '[ぁ-んァ-ン一-龯]'
       )
    ORDER BY
      CASE
        WHEN ai_summary IS NULL
         AND COALESCE(importance_score, 0) >= CASE
           WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
           ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
         END
        THEN 0
        ELSE 1
      END,
      CASE
        WHEN ai_summary IS NULL
         AND COALESCE(importance_score, 0) >= CASE
           WHEN region = 'GLOBAL' THEN ${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
           ELSE ${ARCHIVE_IMPORTANCE_THRESHOLD}::INTEGER
         END
        THEN importance_score
      END DESC NULLS LAST,
      created_at DESC
    LIMIT ${MAX_REPROCESS_ARTICLES}
  `;
  const pendingArticles = pending as PendingNewsArticle[];
  const archivePending = pendingArticles.filter(
    (article) =>
      article.aiSummary === null &&
      isImportantArchiveArticle(article.region, article.importanceScore),
  );
  const archiveIds = new Set(archivePending.map((article) => article.id));
  const regularPending = pendingArticles.filter((article) => !archiveIds.has(article.id));

  const archiveEnrichment = await summarizeArchiveArticles(archivePending, apiKey);
  let archiveSavedCount = 0;
  if (archiveEnrichment.processed.length > 0) {
    const savedArchiveArticles = await db`
      UPDATE news_articles AS article
      SET ai_summary = COALESCE(article.ai_summary, enrichment.ai_summary),
          glossary = CASE
            WHEN article.ai_summary IS NULL THEN enrichment.glossary
            ELSE article.glossary
          END
      FROM jsonb_to_recordset(${JSON.stringify(
        archiveEnrichment.processed,
      )}::jsonb) AS enrichment(
        id INTEGER,
        ai_summary TEXT,
        glossary JSONB
      )
      WHERE article.id = enrichment.id
      RETURNING article.id
    `;
    archiveSavedCount = savedArchiveArticles.length;
  }

  const enrichment = await enrichNewsArticles(regularPending, apiKey);
  const pendingById = new Map(regularPending.map((article) => [article.id, article]));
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
    return {
      processed: archiveSavedCount,
      errors: [...archiveEnrichment.errors, ...enrichment.errors],
    };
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

  return {
    processed: archiveSavedCount + saved.length,
    errors: [...archiveEnrichment.errors, ...enrichment.errors],
  };
}
