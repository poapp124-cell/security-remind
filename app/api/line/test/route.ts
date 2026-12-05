import { sendLinePushMessage } from "@/lib/line-notify";

export async function POST() {
  const result = await sendLinePushMessage("Security Morning BriefのLINE通知テストです。");

  if (!result.sent) {
    return Response.json({ error: result.error }, { status: 503 });
  }

  return Response.json({ sent: true });
}
