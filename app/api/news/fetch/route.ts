import Parser from "rss-parser";
import { apiError } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { enrichNewsArticles, type NewsEnrichmentInput } from "@/lib/gemini-news";

type FeedRegion = "JP" | "GLOBAL" | "DOMESTIC";

type FeedDefinition = {
  name: string;
  region: FeedRegion;
  url: string;
};

type FeedItem = {
  content?: string;
  contentSnippet?: string;
  description?: string;
  guid?: string;
  isoDate?: string;
  link?: string;
  pubDate?: string;
  summary?: string;
  title?: string;
};

type ArticleInsert = {
  region: FeedRegion;
  title: string;
  summary: string | null;
  detail_content: string | null;
  source_name: string;
  source_url: string;
  published_at: string | null;
};

const FEEDS: FeedDefinition[] = [
  { name: "IPA", region: "JP", url: "https://www.ipa.go.jp/security/alert-rss.rdf" },
  { name: "JVN", region: "JP", url: "https://jvn.jp/rss/jvn.rdf" },
  { name: "Zenn", region: "JP", url: "https://zenn.dev/topics/security/feed" },
  { name: "The Hacker News", region: "GLOBAL", url: "https://feeds.feedburner.com/TheHackersNews" },
  { name: "BleepingComputer", region: "GLOBAL", url: "https://www.bleepingcomputer.com/feed/" },
  { name: "NHKニュース", region: "DOMESTIC", url: "https://www.nhk.or.jp/rss/news/cat0.xml" },
  { name: "Yahoo!ニュース・トピックス", region: "DOMESTIC", url: "https://news.yahoo.co.jp/rss/topics/top-picks.xml" },
];

const MAX_FEED_SIZE = 2_000_000;
const MAX_ARTICLES_PER_FEED = 10;
const MAX_DETAIL_LENGTH = 20_000;

const parser = new Parser<Record<string, unknown>, FeedItem>();

function stripHtml(value: string) {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;|&#xA0;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, value: string) => decodeCodePoint(Number(value)))
    .replace(/&#x([\da-f]+);/gi, (_, value: string) =>
      decodeCodePoint(Number.parseInt(value, 16)),
    )
    .replace(/\s+/g, " ")
    .trim();
}

function decodeCodePoint(value: number) {
  return value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : " ";
}

function toSummary(value: string | null) {
  if (!value) return null;
  const characters = Array.from(value);
  return characters.length > 200 ? `${characters.slice(0, 200).join("")}…` : value;
}

function articleFromItem(feed: FeedDefinition, item: FeedItem): ArticleInsert | null {
  const title = stripHtml(item.title ?? "");
  const sourceUrl = item.link ?? item.guid;

  if (!title || !sourceUrl) return null;

  let normalizedUrl: string;
  try {
    const url = new URL(sourceUrl, feed.url);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    normalizedUrl = url.toString();
  } catch {
    return null;
  }

  const rawContent =
    item.contentSnippet ?? item.description ?? item.content ?? item.summary ?? "";
  const detailContent = stripHtml(rawContent).slice(0, MAX_DETAIL_LENGTH) || null;
  const parsedDate = item.isoDate ?? item.pubDate;
  const publishedAt =
    parsedDate && !Number.isNaN(new Date(parsedDate).getTime())
      ? new Date(parsedDate).toISOString()
      : null;

  return {
    region: feed.region,
    title,
    summary: toSummary(detailContent),
    detail_content: detailContent,
    source_name: feed.name,
    source_url: normalizedUrl,
    published_at: publishedAt,
  };
}

async function fetchFeed(feed: FeedDefinition) {
  const response = await fetch(feed.url, {
    headers: {
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
      "User-Agent": "SecurityMorningBrief/1.0",
    },
    signal: AbortSignal.timeout(8_000),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const xml = await response.text();
  if (xml.length > MAX_FEED_SIZE) {
    throw new Error("フィードサイズが上限を超えています。");
  }

  const parsed = await parser.parseString(xml);
  return parsed.items
    .slice(0, MAX_ARTICLES_PER_FEED)
    .map((item) => articleFromItem(feed, item))
    .filter((article): article is ArticleInsert => article !== null);
}

function errorMessage(reason: unknown) {
  if (reason instanceof Error) return reason.message.slice(0, 200);
  return "不明なエラー";
}

async function fetchAndSaveNews() {
  const results = await Promise.allSettled(
    FEEDS.map(async (feed) => ({
      feed,
      articles: await fetchFeed(feed),
    })),
  );
  const articles: ArticleInsert[] = [];
  const errors: { source: string; message: string }[] = [];

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      articles.push(...result.value.articles);
    } else {
      errors.push({
        source: FEEDS[index].name,
        message: errorMessage(result.reason),
      });
    }
  });

  const added = { JP: 0, GLOBAL: 0, DOMESTIC: 0 };
  const apiKey = process.env.GEMINI_API_KEY;
  const db = articles.length > 0 || apiKey ? getDb() : null;

  if (articles.length > 0 && db) {
    const inserted = await db`
      INSERT INTO news_articles (
        region, title, summary, detail_content, source_name, source_url, published_at
      )
      SELECT article.region, article.title, article.summary, article.detail_content,
             article.source_name, article.source_url, article.published_at
      FROM jsonb_to_recordset(${JSON.stringify(articles)}::jsonb) AS article(
        region VARCHAR(10),
        title TEXT,
        summary TEXT,
        detail_content TEXT,
        source_name VARCHAR(100),
        source_url TEXT,
        published_at TIMESTAMP WITH TIME ZONE
      )
      ON CONFLICT (source_url) DO NOTHING
      RETURNING region
    `;

    for (const article of inserted) {
      if (article.region === "JP") added.JP += 1;
      else if (article.region === "GLOBAL") added.GLOBAL += 1;
      else if (article.region === "DOMESTIC") added.DOMESTIC += 1;
    }
  }

  let aiProcessed = 0;
  if (apiKey && db) {
    const pending = await db`
      SELECT id, region, title, summary, detail_content AS "detailContent"
      FROM news_articles
      WHERE importance_reason IS NULL
      ORDER BY created_at DESC
      LIMIT 100
    `;
    const enrichmentInputs = pending as NewsEnrichmentInput[];
    const enrichment = await enrichNewsArticles(enrichmentInputs, apiKey);
    errors.push(...enrichment.errors);

    const pendingById = new Map(enrichmentInputs.map((article) => [article.id, article]));
    const updates = enrichment.processed.map((result) => {
      const original = pendingById.get(result.id);
      const isGlobal = original?.region === "GLOBAL";
      const translatedDetail =
        isGlobal && original && result.translatedDetail
          ? `${result.translatedDetail}\n\n原文タイトル: ${original.title}`
          : null;

      return {
        id: result.id,
        importance_score: result.importanceScore,
        importance_reason: result.importanceReason,
        title: isGlobal ? result.translatedTitle : null,
        summary:
          isGlobal && original && original.summary !== null
            ? result.translatedSummary || original.summary
            : null,
        detail_content: translatedDetail,
      };
    });

    if (updates.length > 0) {
      const saved = await db`
        UPDATE news_articles AS article
        SET importance_score = enrichment.importance_score,
            importance_reason = enrichment.importance_reason,
            title = COALESCE(enrichment.title, article.title),
            summary = COALESCE(enrichment.summary, article.summary),
            detail_content = COALESCE(enrichment.detail_content, article.detail_content)
        FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) AS enrichment(
          id INTEGER,
          importance_score INTEGER,
          importance_reason TEXT,
          title TEXT,
          summary TEXT,
          detail_content TEXT
        )
        WHERE article.id = enrichment.id
        RETURNING article.id
      `;
      aiProcessed = saved.length;
    }
  }

  return Response.json({
    added,
    ai: { enabled: Boolean(apiKey), processed: aiProcessed },
    errors,
  });
}

export async function POST() {
  try {
    return await fetchAndSaveNews();
  } catch (error) {
    return apiError(error);
  }
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "認証されていないCronリクエストです。" }, { status: 401 });
  }

  try {
    return await fetchAndSaveNews();
  } catch (error) {
    return apiError(error);
  }
}
