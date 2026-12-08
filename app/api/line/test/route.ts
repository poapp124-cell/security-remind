import { sendLinePushMessage } from "@/lib/line-notify";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json(
      { error: "CRON_SECRETが設定されていないため実行できません。" },
      { status: 503 },
    );
  }

  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "認証されていないリクエストです。" }, { status: 401 });
  }

  const result = await sendLinePushMessage("SecurityニュースのLINE通知テストです。");

  if (!result.sent) {
    return Response.json({ error: result.error }, { status: 503 });
  }

  return Response.json({ sent: true });
}
