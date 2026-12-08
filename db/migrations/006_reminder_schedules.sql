CREATE TABLE IF NOT EXISTS reminder_schedules (
  id SERIAL PRIMARY KEY,
  time_jst TIME NOT NULL UNIQUE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_sent_date DATE,
  claimed_date DATE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

INSERT INTO reminder_schedules (time_jst, enabled)
VALUES ('08:00'::TIME, TRUE), ('21:00'::TIME, TRUE)
ON CONFLICT (time_jst) DO NOTHING;
