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
    return Response.json({ error: "リマインド時刻IDが不正です。" }, { status: 400 });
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
    !("enabled" in body) ||
    typeof body.enabled !== "boolean"
  ) {
    return Response.json({ error: "enabledには真偽値を指定してください。" }, { status: 400 });
  }

  try {
    const [schedule] = await getDb()`
      UPDATE reminder_schedules
      SET enabled = ${body.enabled}, updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, TO_CHAR(time_jst, 'HH24:MI') AS "timeJst", enabled
    `;
    if (!schedule) {
      return Response.json({ error: "リマインド時刻が見つかりません。" }, { status: 404 });
    }
    return Response.json(schedule);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const id = parseId((await params).id);
  if (id === null) {
    return Response.json({ error: "リマインド時刻IDが不正です。" }, { status: 400 });
  }

  try {
    const deleted = await getDb()`
      DELETE FROM reminder_schedules
      WHERE id = ${id}
      RETURNING id
    `;
    if (deleted.length === 0) {
      return Response.json({ error: "リマインド時刻が見つかりません。" }, { status: 404 });
    }
    return Response.json({ deleted: true });
  } catch (error) {
    return apiError(error);
  }
}
