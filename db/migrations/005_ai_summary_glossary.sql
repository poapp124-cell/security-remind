ALTER TABLE news_articles
  ADD COLUMN IF NOT EXISTS ai_summary TEXT,
  ADD COLUMN IF NOT EXISTS glossary JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE news_articles
SET detail_content = LEFT(detail_content, 1500)
WHERE detail_content IS NOT NULL
  AND LENGTH(detail_content) > 1500;

UPDATE news_articles
SET summary = LEFT(summary, 200)
WHERE summary IS NOT NULL
  AND LENGTH(summary) > 200;
