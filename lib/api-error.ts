export function apiError(error: unknown) {
  console.error("API request failed:", error);

  if (
    error instanceof Error &&
    error.message === "DATABASE_URL is not configured."
  ) {
    return Response.json(
      { error: "DATABASE_URLを設定してから再試行してください。" },
      { status: 503 },
    );
  }

  return Response.json(
    { error: "データベースの処理に失敗しました。接続設定を確認してください。" },
    { status: 500 },
  );
}
