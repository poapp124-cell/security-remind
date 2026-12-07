import { apiError } from "@/lib/api-error";
import { explainGlossaryTerm } from "@/lib/gemini-news";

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
    !("term" in body) ||
    typeof body.term !== "string"
  ) {
    return Response.json({ error: "調べる用語を入力してください。" }, { status: 400 });
  }

  const term = body.term.trim();
  if (!term || Array.from(term).length > 80) {
    return Response.json(
      { error: "用語は1〜80文字で入力してください。" },
      { status: 400 },
    );
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "GEMINI_API_KEYが設定されていないため用語を調べられません。" },
      { status: 503 },
    );
  }

  try {
    const meaning = await explainGlossaryTerm(term, apiKey);
    return Response.json({ term, meaning });
  } catch (error) {
    return apiError(error);
  }
}
