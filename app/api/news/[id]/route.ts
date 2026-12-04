import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: RouteContext) {
  const { id: rawId } = await params;
  const id = Number(rawId);

  if (!Number.isSafeInteger(id) || id < 1) {
    return Response.json({ error: "記事IDが不正です。" }, { status: 400 });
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
    !("isRead" in body) ||
    typeof body.isRead !== "boolean"
  ) {
    return Response.json({ error: "isReadには真偽値を指定してください。" }, { status: 400 });
  }

  try {
    const db = getDb();
    const [article] = await db`
      UPDATE news_articles
      SET is_read = ${body.isRead}
      WHERE id = ${id}
      RETURNING id, is_read AS "isRead"
    `;

    if (!article) {
      return Response.json({ error: "記事が見つかりません。" }, { status: 404 });
    }

    return Response.json(article);
  } catch (error) {
    return apiError(error);
  }
}
