import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

function parseId(rawId: string) {
  const id = Number(rawId);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const id = parseId((await params).id);

  if (id === null) {
    return Response.json({ error: "リマインダーIDが不正です。" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "JSON形式のリクエストが必要です。" }, { status: 400 });
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("isCompleted" in body) ||
    typeof body.isCompleted !== "boolean"
  ) {
    return Response.json(
      { error: "isCompletedには真偽値を指定してください。" },
      { status: 400 },
    );
  }

  try {
    const db = getDb();
    const [reminder] = await db`
      UPDATE reminders
      SET is_completed = ${body.isCompleted}
      WHERE id = ${id}
      RETURNING id, is_completed AS "isCompleted"
    `;

    if (!reminder) {
      return Response.json({ error: "リマインダーが見つかりません。" }, { status: 404 });
    }

    return Response.json(reminder);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const id = parseId((await params).id);

  if (id === null) {
    return Response.json({ error: "リマインダーIDが不正です。" }, { status: 400 });
  }

  try {
    const db = getDb();
    const [reminder] = await db`
      DELETE FROM reminders
      WHERE id = ${id}
      RETURNING id
    `;

    if (!reminder) {
      return Response.json({ error: "リマインダーが見つかりません。" }, { status: 404 });
    }

    return Response.json({ success: true });
  } catch (error) {
    return apiError(error);
  }
}
