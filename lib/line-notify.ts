export type LinePushResult = {
  sent: boolean;
  error?: string;
};

const LINE_PUSH_ENDPOINT = "https://api.line.me/v2/bot/message/push";
const MAX_LINE_TEXT_LENGTH = 5_000;

export function isLineNotifyConfigured() {
  return Boolean(
    process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim() &&
      process.env.LINE_USER_ID?.trim(),
  );
}

function safeErrorMessage(error: unknown, accessToken: string, userId: string) {
  const message =
    typeof error === "string"
      ? error
      : error instanceof Error
        ? error.message
        : "不明なエラー";
  return message
    .split(accessToken).join("[REDACTED]")
    .split(userId).join("[REDACTED]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .slice(0, 200);
}

export async function sendLinePushMessage(text: string): Promise<LinePushResult> {
  const accessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  const userId = process.env.LINE_USER_ID?.trim();

  if (!accessToken || !userId) {
    return {
      sent: false,
      error: "LINE_CHANNEL_ACCESS_TOKENとLINE_USER_IDが設定されていません。",
    };
  }

  if (!text.trim() || text.length > MAX_LINE_TEXT_LENGTH) {
    return {
      sent: false,
      error: `LINE通知は1〜${MAX_LINE_TEXT_LENGTH}文字で指定してください。`,
    };
  }

  try {
    const response = await fetch(LINE_PUSH_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: userId,
        messages: [{ type: "text", text }],
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const details = safeErrorMessage(await response.text(), accessToken, userId);
      return {
        sent: false,
        error: `LINE Messaging APIがHTTP ${response.status}を返しました。${details ? ` ${details}` : ""}`,
      };
    }

    return { sent: true };
  } catch (error) {
    return {
      sent: false,
      error: safeErrorMessage(error, accessToken, userId),
    };
  }
}
