ALTER TABLE news_articles
  ADD COLUMN IF NOT EXISTS importance_score INTEGER DEFAULT 50,
  ADD COLUMN IF NOT EXISTS importance_reason TEXT;

ALTER TABLE news_articles
  DROP CONSTRAINT IF EXISTS news_articles_region_check;

ALTER TABLE news_articles
  ADD CONSTRAINT news_articles_region_check
  CHECK (region IN ('JP', 'GLOBAL', 'DOMESTIC'));
