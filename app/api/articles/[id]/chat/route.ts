import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import {
  answerArticleQuestion,
  type ArticleChatContext,
  type ArticleChatMessage,
} from "@/lib/gemini-news";

type RouteContext = { params: Promise<{ id: string }> };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMessages(value: unknown): ArticleChatMessage[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return null;

  const messages: ArticleChatMessage[] = [];
  let totalLength = 0;
  for (const item of value) {
    if (
      !isRecord(item) ||
      (item.role !== "user" && item.role !== "assistant") ||
      typeof item.content !== "string"
    ) {
      return null;
    }

    const content = item.content.trim();
    const length = Array.from(content).length;
    if (length < 1 || length > 1_200) return null;
    totalLength += length;
    if (totalLength > 6_000) return null;
    messages.push({ role: item.role, content });
  }

  if (messages[messages.length - 1]?.role !== "user") return null;
  return messages;
}

export async function POST(request: Request, { params }: RouteContext) {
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

  const messages = isRecord(body) ? parseMessages(body.messages) : null;
  if (!messages) {
    return Response.json(
      { error: "質問と直近の会話履歴を確認してください（最大8件）。" },
      { status: 400 },
    );
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "GEMINI_API_KEYが設定されていないため記事チャットを利用できません。" },
      { status: 503 },
    );
  }

  try {
    const db = getDb();
    const [row] = await db`
      SELECT id, region, title, summary, detail_content AS "detailContent",
             importance_score AS "importanceScore",
             importance_reason AS "importanceReason",
             ai_summary AS "aiSummary", glossary
      FROM news_articles
      WHERE id = ${id}
    `;
    if (!row) {
      return Response.json({ error: "記事が見つかりません。" }, { status: 404 });
    }
    if (row.region !== "JP" && row.region !== "GLOBAL" && row.region !== "DOMESTIC") {
      return Response.json({ error: "記事の区分が不正です。" }, { status: 500 });
    }

    const glossary = Array.isArray(row.glossary)
      ? row.glossary.flatMap((entry: unknown) =>
          isRecord(entry) &&
          typeof entry.term === "string" &&
          typeof entry.meaning === "string"
            ? [{ term: entry.term, meaning: entry.meaning }]
            : [],
        )
      : [];
    const article: ArticleChatContext = {
      id: row.id,
      region: row.region,
      title: row.title,
      summary: row.summary,
      detailContent: row.detailContent,
      importanceScore:
        typeof row.importanceScore === "number" ? row.importanceScore : null,
      importanceReason:
        typeof row.importanceReason === "string" ? row.importanceReason : null,
      aiSummary: typeof row.aiSummary === "string" ? row.aiSummary : null,
      glossary,
    };

    const answer = await answerArticleQuestion(article, messages, apiKey);
    return Response.json({ answer });
  } catch (error) {
    return apiError(error);
  }
}
