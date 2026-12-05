ALTER TABLE news_articles
  ADD COLUMN IF NOT EXISTS line_notified_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS line_notification_claimed_at TIMESTAMP WITH TIME ZONE;

UPDATE news_articles
SET line_notified_at = NOW()
WHERE line_notified_at IS NULL;

CREATE INDEX IF NOT EXISTS news_articles_line_pending_idx
  ON news_articles (importance_score DESC, created_at DESC)
  WHERE line_notified_at IS NULL;
