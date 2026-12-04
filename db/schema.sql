CREATE TABLE IF NOT EXISTS news_articles (
  id SERIAL PRIMARY KEY,
  region VARCHAR(10) NOT NULL CHECK (region IN ('JP', 'GLOBAL')),
  title TEXT NOT NULL,
  summary TEXT,
  detail_content TEXT,
  source_name VARCHAR(100),
  source_url TEXT UNIQUE NOT NULL,
  published_at TIMESTAMP WITH TIME ZONE,
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reminders (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  note TEXT,
  remind_at TIMESTAMP WITH TIME ZONE NOT NULL,
  is_completed BOOLEAN DEFAULT FALSE,
  related_news_id INTEGER REFERENCES news_articles(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS news_articles_region_published_at_idx
  ON news_articles (region, published_at DESC);

CREATE INDEX IF NOT EXISTS reminders_remind_at_idx
  ON reminders (remind_at ASC);
