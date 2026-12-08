ALTER TABLE news_articles
  ADD COLUMN IF NOT EXISTS recommended_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS recommendation_claimed_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS news_articles_recommendation_history_idx
  ON news_articles (recommended_at, importance_score DESC, created_at DESC);
