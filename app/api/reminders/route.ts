import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";

export async function GET() {
  try {
    const db = getDb();
    const reminders = await db`
      SELECT id, title, note, remind_at AS "remindAt",
             is_completed AS "isCompleted", related_news_id AS "relatedNewsId"
      FROM reminders
      ORDER BY remind_at ASC, created_at ASC
    `;

    return Response.json(reminders);
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "JSON形式のリクエストが必要です。" }, { status: 400 });
  }

  if (typeof body !== "object" || body === null) {
    return Response.json({ error: "入力内容を確認してください。" }, { status: 400 });
  }

  const title = "title" in body && typeof body.title === "string" ? body.title.trim() : "";
  const remindAt = "remindAt" in body && typeof body.remindAt === "string" ? body.remindAt : "";
  const noteValue = "note" in body ? body.note : null;
  const relatedNewsValue = "relatedNewsId" in body ? body.relatedNewsId : null;
  const note = typeof noteValue === "string" ? noteValue.trim() : null;
  const relatedNewsId = typeof relatedNewsValue === "number" ? relatedNewsValue : null;
  const remindDate = new Date(remindAt);

  if (
    !title ||
    title.length > 300 ||
    !remindAt ||
    Number.isNaN(remindDate.getTime()) ||
    (noteValue !== null && typeof noteValue !== "string") ||
    (relatedNewsValue !== null && typeof relatedNewsValue !== "number")
  ) {
    return Response.json(
      { error: "タイトル（300文字以内）と有効な日時を入力してください。" },
      { status: 400 },
    );
  }

  if (
    relatedNewsId !== null &&
    (!Number.isSafeInteger(relatedNewsId) || relatedNewsId < 1)
  ) {
    return Response.json({ error: "関連ニュースIDが不正です。" }, { status: 400 });
  }

  try {
    const db = getDb();
    const [reminder] = await db`
      INSERT INTO reminders (title, note, remind_at, related_news_id)
      VALUES (${title}, ${note}, ${remindDate.toISOString()}, ${relatedNewsId})
      RETURNING id, title, note, remind_at AS "remindAt",
                is_completed AS "isCompleted", related_news_id AS "relatedNewsId"
    `;

    return Response.json(reminder, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
