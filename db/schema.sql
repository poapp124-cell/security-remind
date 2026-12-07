CREATE TABLE IF NOT EXISTS news_articles (
  id SERIAL PRIMARY KEY,
  region VARCHAR(10) NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  detail_content TEXT,
  source_name VARCHAR(100),
  source_url TEXT UNIQUE NOT NULL,
  published_at TIMESTAMP WITH TIME ZONE,
  is_read BOOLEAN DEFAULT FALSE,
  importance_score INTEGER DEFAULT 50,
  importance_reason TEXT,
  ai_summary TEXT,
  glossary JSONB NOT NULL DEFAULT '[]'::jsonb,
  line_notified_at TIMESTAMP WITH TIME ZONE,
  line_notification_claimed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE news_articles
  ADD COLUMN IF NOT EXISTS importance_score INTEGER DEFAULT 50,
  ADD COLUMN IF NOT EXISTS importance_reason TEXT,
  ADD COLUMN IF NOT EXISTS ai_summary TEXT,
  ADD COLUMN IF NOT EXISTS glossary JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS line_notified_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS line_notification_claimed_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE news_articles
  DROP CONSTRAINT IF EXISTS news_articles_region_check;

ALTER TABLE news_articles
  ADD CONSTRAINT news_articles_region_check
  CHECK (region IN ('JP', 'GLOBAL', 'DOMESTIC'));

CREATE TABLE IF NOT EXISTS reminders (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  note TEXT,
  remind_at TIMESTAMP WITH TIME ZONE NOT NULL,
  is_completed BOOLEAN DEFAULT FALSE,
  related_news_id INTEGER REFERENCES news_articles(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value BOOLEAN NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS news_articles_region_published_at_idx
  ON news_articles (region, published_at DESC);

CREATE INDEX IF NOT EXISTS news_articles_line_pending_idx
  ON news_articles (importance_score DESC, created_at DESC)
  WHERE line_notified_at IS NULL;

CREATE INDEX IF NOT EXISTS reminders_remind_at_idx
  ON reminders (remind_at ASC);
