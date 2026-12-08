import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export async function GET() {
  try {
    const schedules = await getDb()`
      SELECT id, TO_CHAR(time_jst, 'HH24:MI') AS "timeJst", enabled
      FROM reminder_schedules
      ORDER BY time_jst ASC
    `;
    return Response.json(schedules);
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

  if (
    typeof body !== "object" ||
    body === null ||
    !("timeJst" in body) ||
    typeof body.timeJst !== "string" ||
    !TIME_PATTERN.test(body.timeJst)
  ) {
    return Response.json({ error: "時刻はHH:MM形式で指定してください。" }, { status: 400 });
  }

  try {
    const [schedule] = await getDb()`
      INSERT INTO reminder_schedules (time_jst, enabled)
      VALUES (${body.timeJst}::TIME, TRUE)
      ON CONFLICT (time_jst) DO NOTHING
      RETURNING id, TO_CHAR(time_jst, 'HH24:MI') AS "timeJst", enabled
    `;
    if (!schedule) {
      return Response.json({ error: "その時刻はすでに登録されています。" }, { status: 409 });
    }
    return Response.json(schedule, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
