import type { getDb } from "@/lib/db";

type Database = ReturnType<typeof getDb>;

export type NotificationPreferences = {
  importantNewsEnabled: boolean;
  dailyReminderEnabled: boolean;
};

const DEFAULT_PREFERENCES: NotificationPreferences = {
  importantNewsEnabled: true,
  dailyReminderEnabled: true,
};

export async function getNotificationPreferences(db: Database) {
  const rows = await db`
    SELECT setting_key AS key, setting_value AS enabled
    FROM app_settings
    WHERE setting_key IN ('important_news_line_enabled', 'daily_reminder_line_enabled')
  `;
  const preferences = { ...DEFAULT_PREFERENCES };

  for (const row of rows) {
    if (row.key === "important_news_line_enabled") {
      preferences.importantNewsEnabled = row.enabled;
    } else if (row.key === "daily_reminder_line_enabled") {
      preferences.dailyReminderEnabled = row.enabled;
    }
  }

  return preferences;
}

export async function saveNotificationPreferences(
  db: Database,
  preferences: NotificationPreferences,
) {
  await db`
    INSERT INTO app_settings (setting_key, setting_value)
    VALUES
      ('important_news_line_enabled', ${preferences.importantNewsEnabled}),
      ('daily_reminder_line_enabled', ${preferences.dailyReminderEnabled})
    ON CONFLICT (setting_key) DO UPDATE
    SET setting_value = EXCLUDED.setting_value,
        updated_at = NOW()
  `;

  return getNotificationPreferences(db);
}
