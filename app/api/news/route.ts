import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";

export async function GET(request: Request) {
  const region = new URL(request.url).searchParams.get("region");

  if (region && !["JP", "GLOBAL", "DOMESTIC"].includes(region)) {
    return Response.json(
      { error: "regionはJP、GLOBAL、DOMESTICのいずれかを指定してください。" },
      { status: 400 },
    );
  }

  try {
    const db = getDb();
    const articles = region
      ? await db`
          SELECT id, region, title, summary, detail_content AS "detailContent",
                 source_name AS "sourceName", source_url AS "sourceUrl",
                 published_at AS "publishedAt", is_read AS "isRead",
                 importance_score AS "importanceScore",
                 importance_reason AS "importanceReason",
                 ai_summary AS "aiSummary", glossary
          FROM news_articles
          WHERE region = ${region}
          ORDER BY published_at DESC NULLS LAST, created_at DESC
        `
      : await db`
          SELECT id, region, title, summary, detail_content AS "detailContent",
                 source_name AS "sourceName", source_url AS "sourceUrl",
                 published_at AS "publishedAt", is_read AS "isRead",
                 importance_score AS "importanceScore",
                 importance_reason AS "importanceReason",
                 ai_summary AS "aiSummary", glossary
          FROM news_articles
          ORDER BY published_at DESC NULLS LAST, created_at DESC
        `;

    return Response.json(articles);
  } catch (error) {
    return apiError(error);
  }
}
