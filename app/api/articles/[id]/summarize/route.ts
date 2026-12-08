import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import {
  generateArticleSummary,
  type NewsEnrichmentInput,
} from "@/lib/gemini-news";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: RouteContext) {
  const { id: rawId } = await params;
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id < 1) {
    return Response.json({ error: "記事IDが不正です。" }, { status: 400 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "GEMINI_API_KEYが設定されていないため生成できません。" },
      { status: 503 },
    );
  }

  try {
    const db = getDb();
    const [article] = await db`
      SELECT id, region, title, summary, detail_content AS "detailContent"
      FROM news_articles
      WHERE id = ${id}
    `;
    if (!article) {
      return Response.json({ error: "記事が見つかりません。" }, { status: 404 });
    }
    if (
      article.region !== "JP" &&
      article.region !== "GLOBAL" &&
      article.region !== "DOMESTIC"
    ) {
      return Response.json({ error: "記事の区分が不正です。" }, { status: 500 });
    }

    const articleInput: NewsEnrichmentInput = {
      id: article.id,
      region: article.region,
      title: article.title,
      summary: article.summary,
      detailContent: article.detailContent,
    };

    const result = await generateArticleSummary(articleInput, apiKey);
    const [saved] = await db`
      UPDATE news_articles
      SET ai_summary = ${result.aiSummary},
          glossary = ${JSON.stringify(result.glossary)}::jsonb
      WHERE id = ${id}
      RETURNING ai_summary AS "aiSummary", glossary
    `;

    return Response.json(saved);
  } catch (error) {
    return apiError(error);
  }
}
