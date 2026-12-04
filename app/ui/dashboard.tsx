"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type NewsArticle = {
  id: number;
  region: "JP" | "GLOBAL" | "DOMESTIC";
  title: string;
  summary: string | null;
  detailContent: string | null;
  sourceName: string | null;
  sourceUrl: string;
  publishedAt: string | null;
  isRead: boolean;
  importanceScore: number | null;
  importanceReason: string | null;
};

type Reminder = {
  id: number;
  title: string;
  note: string | null;
  remindAt: string;
  isCompleted: boolean;
  relatedNewsId: number | null;
};

type ApiError = { error?: string };

type NewsFetchResult = {
  added: { JP: number; GLOBAL: number; DOMESTIC: number };
  ai: { enabled: boolean; processed: number };
  errors: { source: string; message: string }[];
};

const REGION_TABS = [
  { value: "JP", label: "日本セキュリティ" },
  { value: "GLOBAL", label: "海外セキュリティ" },
  { value: "DOMESTIC", label: "国内重要ニュース" },
] as const;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const result = (await response.json()) as T & ApiError;

  if (!response.ok) {
    throw new Error(result.error ?? "リクエストに失敗しました。");
  }

  return result;
}

function localDateTimeValue(date: Date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

function formatDate(value: string | null) {
  if (!value) return "日付未設定";

  return new Intl.DateTimeFormat("ja-JP", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatReminderDate(value: string) {
  return new Intl.DateTimeFormat("ja-JP", {
    month: "short",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export default function Dashboard() {
  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [today, setToday] = useState("");
  const [region, setRegion] = useState<NewsArticle["region"]>("JP");
  const [sortMode, setSortMode] = useState<"importance" | "newest">("importance");
  const [selectedArticle, setSelectedArticle] = useState<NewsArticle | null>(null);
  const [title, setTitle] = useState("");
  const [remindAt, setRemindAt] = useState("");
  const [relatedNewsId, setRelatedNewsId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fetchingNews, setFetchingNews] = useState(false);

  const visibleArticles = useMemo(() => {
    return articles
      .filter((article) => article.region === region)
      .sort((left, right) => {
        if (sortMode === "importance") {
          const importanceDifference =
            (right.importanceScore ?? 50) - (left.importanceScore ?? 50);
          if (importanceDifference !== 0) return importanceDifference;
        }

        const leftPublishedAt = left.publishedAt ? Date.parse(left.publishedAt) : 0;
        const rightPublishedAt = right.publishedAt ? Date.parse(right.publishedAt) : 0;
        return rightPublishedAt - leftPublishedAt || right.id - left.id;
      });
  }, [articles, region, sortMode]);
  const openReminders = reminders.filter((reminder) => !reminder.isCompleted);
  const completedReminders = reminders.filter((reminder) => reminder.isCompleted);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const [newsData, reminderData] = await Promise.all([
        requestJson<NewsArticle[]>("/api/news"),
        requestJson<Reminder[]>("/api/reminders"),
      ]);
      setArticles(newsData);
      setReminders(reminderData);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "データを読み込めませんでした。",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setToday(
        new Intl.DateTimeFormat("ja-JP", {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: "long",
          timeZone: "Asia/Tokyo",
        }).format(new Date()),
      );
      setRemindAt(localDateTimeValue(new Date(Date.now() + 24 * 60 * 60 * 1000)));
      void loadData();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadData]);

  useEffect(() => {
    if (!selectedArticle) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSelectedArticle(null);
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedArticle]);

  async function markAsRead(article: NewsArticle) {
    setSelectedArticle(article);
    if (article.isRead) return;

    try {
      await requestJson(`/api/news/${article.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isRead: true }),
      });
      setArticles((current) =>
        current.map((item) => (item.id === article.id ? { ...item, isRead: true } : item)),
      );
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : "既読状態を更新できませんでした。",
      );
    }
  }

  async function addReminder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");

    try {
      await requestJson<Reminder>("/api/reminders", {
        method: "POST",
        body: JSON.stringify({
          title,
          remindAt: new Date(remindAt).toISOString(),
          relatedNewsId,
        }),
      });
      setTitle("");
      setRelatedNewsId(null);
      setRemindAt(localDateTimeValue(new Date(Date.now() + 24 * 60 * 60 * 1000)));
      setNotice("リマインダーを追加しました。");
      await loadData();
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : "追加に失敗しました。",
      );
    } finally {
      setSaving(false);
    }
  }

  async function toggleReminder(reminder: Reminder) {
    setError("");
    try {
      await requestJson(`/api/reminders/${reminder.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isCompleted: !reminder.isCompleted }),
      });
      await loadData();
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : "更新に失敗しました。",
      );
    }
  }

  async function deleteReminder(id: number) {
    setError("");
    try {
      await requestJson(`/api/reminders/${id}`, { method: "DELETE" });
      await loadData();
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : "削除に失敗しました。",
      );
    }
  }

  async function fetchLatestNews() {
    setFetchingNews(true);
    setError("");
    setNotice("");

    try {
      const result = await requestJson<NewsFetchResult>("/api/news/fetch", {
        method: "POST",
      });
      await loadData();
      setNotice(
        `新規取得: JP ${result.added.JP}件、GLOBAL ${result.added.GLOBAL}件、国内ニュース ${result.added.DOMESTIC}件。${
          result.ai.enabled
            ? `AI判定 ${result.ai.processed}件`
            : "GEMINI_API_KEY未設定のためAI判定は未実行"
        }`,
      );
      if (result.errors.length > 0) {
        setError(
          `取得またはAI処理で問題があった項目: ${result.errors
            .map((feed) => `${feed.source}（${feed.message}）`)
            .join("、")}`,
        );
      }
    } catch (fetchError) {
      setError(
        fetchError instanceof Error
          ? fetchError.message
          : "ニュース取得に失敗しました。",
      );
    } finally {
      setFetchingNews(false);
    }
  }

  function prepareNewsReminder(article: NewsArticle) {
    setTitle(`「${article.title}」を復習`);
    setRelatedNewsId(article.id);
    setSelectedArticle(null);
    setNotice("ニュースを関連付けました。日時を指定して追加してください。");
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-7 lg:px-10">
      <header className="mb-8 flex flex-col gap-5 border-b border-[#202a35] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#70e1b5]">
            <span className="inline-block size-2 rounded-full bg-[#70e1b5] shadow-[0_0_12px_#70e1b5]" />
            Personal security briefing
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f1f5f8] sm:text-[30px]">
            Security Morning Brief
          </h1>
          <p className="mt-2 text-sm text-[#8895a4]">
            今日の脅威を知り、小さな学びを積み重ねる。
          </p>
        </div>
        <div className="flex items-center gap-3 self-start rounded-xl border border-[#202a35] bg-[#10161e] px-4 py-3 sm:self-auto">
          <span className="grid size-9 place-items-center rounded-lg bg-[#1a2928] text-[#70e1b5]">
            <CalendarIcon />
          </span>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#718092]">
              Today
            </p>
            <p className="mt-0.5 text-sm font-medium text-[#dce4eb]">{today}</p>
          </div>
        </div>
      </header>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:max-w-[480px]">
        <StatCard label="今日のニュース" value={articles.length} suffix="件" />
        <StatCard label="学習リマインダー" value={openReminders.length} suffix="件" />
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start justify-between gap-4 rounded-xl border border-[#633b42] bg-[#281b21] px-4 py-3 text-sm text-[#ffc3c1]"
        >
          <span>{error}</span>
          <button
            className="shrink-0 text-xs font-semibold text-[#ffd9d6] underline underline-offset-4"
            onClick={() => void loadData()}
          >
            再試行
          </button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="mb-5 rounded-xl border border-[#285342] bg-[#13271f] px-4 py-3 text-sm text-[#9de8c5]"
        >
          {notice}
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(330px,0.8fr)]">
        <section className="min-w-0 rounded-2xl border border-[#202a35] bg-[#10161e]/90 p-4 sm:p-6">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.15em] text-[#70e1b5]">
                <PulseIcon />
                Intelligence feed
              </div>
              <h2 className="text-lg font-semibold text-[#edf2f6]">セキュリティニュース</h2>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-[#778596]">
                {visibleArticles.length} ARTICLES
              </span>
              <button
                onClick={() => void fetchLatestNews()}
                disabled={fetchingNews}
                className="flex h-9 items-center justify-center gap-2 rounded-lg border border-[#315c4d] bg-[#173128] px-3 text-xs font-semibold text-[#9de8c5] transition hover:border-[#4a8d70] hover:bg-[#1c3b2e] disabled:cursor-wait disabled:opacity-60"
              >
                <RefreshIcon spinning={fetchingNews} />
                {fetchingNews ? "取得中…" : "最新ニュースを取得"}
              </button>
            </div>
          </div>

          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap rounded-lg border border-[#27323e] bg-[#0b1016] p-1">
              {REGION_TABS.map(({ value, label }) => (
                <button
                  key={value}
                  onClick={() => setRegion(value)}
                  className={`rounded-md px-4 py-2 text-xs font-semibold transition ${
                    region === value
                      ? "bg-[#203c35] text-[#8de8c1] shadow-sm"
                      : "text-[#8491a0] hover:text-[#e8edf2]"
                  }`}
                  aria-pressed={region === value}
                >
                  {label}
                  <span className="ml-2 opacity-70">
                    {articles.filter((item) => item.region === value).length}
                  </span>
                </button>
              ))}
            </div>
            <div
              className="flex rounded-lg border border-[#27323e] bg-[#0b1016] p-1"
              aria-label="ニュースの並び順"
            >
              <button
                onClick={() => setSortMode("importance")}
                aria-pressed={sortMode === "importance"}
                className={`rounded-md px-3 py-2 text-xs font-medium transition ${
                  sortMode === "importance"
                    ? "bg-[#25313b] text-[#e2e9ef]"
                    : "text-[#8491a0] hover:text-[#e8edf2]"
                }`}
              >
                重要度順（AI推奨）
              </button>
              <button
                onClick={() => setSortMode("newest")}
                aria-pressed={sortMode === "newest"}
                className={`rounded-md px-3 py-2 text-xs font-medium transition ${
                  sortMode === "newest"
                    ? "bg-[#25313b] text-[#e2e9ef]"
                    : "text-[#8491a0] hover:text-[#e8edf2]"
                }`}
              >
                新着順
              </button>
            </div>
          </div>

          {loading && articles.length === 0 ? (
            <div className="grid min-h-64 place-items-center text-sm text-[#8491a0]">
              ニュースを読み込み中…
            </div>
          ) : visibleArticles.length ? (
            <div className="space-y-3">
              {visibleArticles.map((article) => (
                <button
                  key={article.id}
                  onClick={() => void markAsRead(article)}
                  className="group w-full rounded-xl border border-[#202a35] bg-[#121922] p-4 text-left transition hover:border-[#396151] hover:bg-[#151f28] sm:p-5"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8794a2]">
                      <span className="rounded border border-[#2b3945] bg-[#17212b] px-2 py-1 font-medium text-[#c2cbd4]">
                        {article.sourceName || "出典未設定"}
                      </span>
                      <span>{formatDate(article.publishedAt)}</span>
                    </div>
                    {article.isRead ? (
                      <span className="rounded-full border border-[#2b3945] px-2.5 py-1 text-[10px] font-medium text-[#82909f]">
                        既読
                      </span>
                    ) : (
                      <span className="rounded-full border border-[#315c4d] bg-[#173128] px-2.5 py-1 text-[10px] font-semibold text-[#8de8c1]">
                        未読
                      </span>
                    )}
                  </div>
                  <h3 className="text-[15px] font-semibold leading-6 text-[#e4ebf1] transition group-hover:text-[#9de8c5]">
                    {article.title}
                  </h3>
                  <p className="mt-2 line-clamp-3 whitespace-pre-line text-[13px] leading-[1.75] text-[#9aa6b3]">
                    {article.summary || "要約はまだありません。"}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold ${
                        (article.importanceScore ?? 50) >= 80
                          ? "border-[#684247] bg-[#331f25] text-[#ffaaa8]"
                          : (article.importanceScore ?? 50) >= 60
                            ? "border-[#665533] bg-[#302a1c] text-[#f0cf83]"
                            : "border-[#315447] bg-[#172a24] text-[#91daba]"
                      }`}
                    >
                      重要度 {article.importanceScore ?? 50}
                    </span>
                    <span className="text-[11px] leading-5 text-[#8492a1]">
                      {article.importanceReason || "AI未判定"}
                    </span>
                  </div>
                  <div className="mt-3 flex items-center gap-1 text-[11px] font-medium text-[#70e1b5] opacity-80 group-hover:opacity-100">
                    詳細を読む <ArrowIcon />
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              title={loading ? "読み込み中…" : "ニュースがありません"}
              description="db/seed.sql を実行するとサンプル記事を表示できます。"
            />
          )}
        </section>

        <aside className="rounded-2xl border border-[#202a35] bg-[#10161e]/90 p-4 sm:p-6">
          <div className="mb-5">
            <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.15em] text-[#e5b968]">
              <CheckIcon />
              Learning queue
            </div>
            <div className="flex items-end justify-between gap-3">
              <h2 className="text-lg font-semibold text-[#edf2f6]">学習リマインダー</h2>
              <span className="text-xs text-[#778596]">{openReminders.length} ACTIVE</span>
            </div>
          </div>

          <form
            onSubmit={addReminder}
            className="mb-6 rounded-xl border border-[#28333f] bg-[#0d131a] p-4"
          >
            <label
              htmlFor="reminder-title"
              className="mb-2 block text-xs font-medium text-[#bbc5cf]"
            >
              タスク
            </label>
            <input
              id="reminder-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
              maxLength={300}
              placeholder="例: 多要素認証の設定を見直す"
              className="mb-3 h-10 w-full rounded-lg border border-[#28333f] bg-[#111922] px-3 text-sm text-[#e8edf2] outline-none placeholder:text-[#657282] focus:border-[#4a8d70]"
            />
            <label
              htmlFor="reminder-date"
              className="mb-2 block text-xs font-medium text-[#bbc5cf]"
            >
              リマインド日時
            </label>
            <input
              id="reminder-date"
              type="datetime-local"
              value={remindAt}
              onChange={(event) => setRemindAt(event.target.value)}
              required
              className="mb-3 h-10 w-full rounded-lg border border-[#28333f] bg-[#111922] px-3 text-sm text-[#d6dee6] outline-none [color-scheme:dark] focus:border-[#4a8d70]"
            />
            {relatedNewsId !== null && (
              <div className="mb-3 flex items-center justify-between rounded-lg bg-[#17251f] px-3 py-2 text-xs text-[#9de8c5]">
                <span>ニュース記事と関連付け済み</span>
                <button
                  type="button"
                  onClick={() => setRelatedNewsId(null)}
                  className="text-[#829b8f] hover:text-white"
                  aria-label="関連ニュースを解除"
                >
                  解除
                </button>
              </div>
            )}
            <button
              type="submit"
              disabled={saving}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#70e1b5] px-4 text-sm font-semibold text-[#0b1712] transition hover:bg-[#8debc4] disabled:cursor-wait disabled:opacity-60"
            >
              <PlusIcon />
              {saving ? "追加中…" : "リマインダーを追加"}
            </button>
          </form>

          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#96a3b1]">
              次のタスク
            </h3>
            <span className="text-[11px] text-[#687687]">期限順</span>
          </div>
          {openReminders.length ? (
            <ul className="space-y-2.5">
              {openReminders.map((reminder) => (
                <ReminderItem
                  key={reminder.id}
                  reminder={reminder}
                  onToggle={() => void toggleReminder(reminder)}
                  onDelete={() => void deleteReminder(reminder.id)}
                />
              ))}
            </ul>
          ) : (
            <EmptyState
              title="予定はありません"
              description="学習タスクを追加して、次の一歩を決めましょう。"
            />
          )}

          {completedReminders.length > 0 && (
            <details className="mt-5 border-t border-[#202a35] pt-4">
              <summary className="cursor-pointer text-xs font-medium text-[#83909e] hover:text-[#c5ced6]">
                完了済み ({completedReminders.length})
              </summary>
              <ul className="mt-3 space-y-2">
                {completedReminders.map((reminder) => (
                  <ReminderItem
                    key={reminder.id}
                    reminder={reminder}
                    onToggle={() => void toggleReminder(reminder)}
                    onDelete={() => void deleteReminder(reminder.id)}
                  />
                ))}
              </ul>
            </details>
          )}
        </aside>
      </div>

      {selectedArticle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#030609]/80 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedArticle(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="article-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#2b3944] bg-[#111820] shadow-2xl"
          >
            <div className="sticky top-0 flex items-center justify-between border-b border-[#202a35] bg-[#111820]/95 px-5 py-4 backdrop-blur sm:px-7">
              <span className="text-xs font-semibold uppercase tracking-[0.15em] text-[#70e1b5]">
                Article briefing
              </span>
              <button
                onClick={() => setSelectedArticle(null)}
                className="grid size-8 place-items-center rounded-lg text-[#9ba7b3] hover:bg-[#202a35] hover:text-white"
                aria-label="閉じる"
              >
                <CloseIcon />
              </button>
            </div>
            <div className="px-5 py-6 sm:px-7 sm:py-7">
              <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[#8794a2]">
                <span className="rounded border border-[#2b3945] bg-[#17212b] px-2 py-1 text-[#c2cbd4]">
                  {selectedArticle.sourceName || "出典未設定"}
                </span>
                <span>{formatDate(selectedArticle.publishedAt)}</span>
              </div>
              <h2
                id="article-title"
                className="text-xl font-semibold leading-8 text-[#f0f4f7] sm:text-2xl"
              >
                {selectedArticle.title}
              </h2>
              {selectedArticle.summary && (
                <p className="mt-5 whitespace-pre-line border-l-2 border-[#70e1b5] pl-4 text-sm leading-7 text-[#b8c3cd]">
                  {selectedArticle.summary}
                </p>
              )}
              <div className="my-6 border-t border-[#202a35]" />
              <h3 className="mb-3 text-sm font-semibold text-[#dce4eb]">詳しい解説</h3>
              <p className="whitespace-pre-line text-sm leading-7 text-[#9ba8b5]">
                {selectedArticle.detailContent || "詳しい解説はまだ登録されていません。"}
              </p>
              <div className="mt-7 flex flex-col gap-3 border-t border-[#202a35] pt-5 sm:flex-row">
                <button
                  onClick={() => prepareNewsReminder(selectedArticle)}
                  className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#70e1b5] px-4 text-sm font-semibold text-[#0b1712] transition hover:bg-[#8debc4]"
                >
                  <PlusIcon />
                  このニュースを復習リマインダーに追加
                </button>
                <a
                  href={selectedArticle.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#35414d] px-4 text-sm font-medium text-[#cbd4dc] transition hover:border-[#657584] hover:bg-[#1a242e]"
                >
                  元記事を開く <ExternalIcon />
                </a>
              </div>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

function StatCard({ label, value, suffix }: { label: string; value: number; suffix: string }) {
  return (
    <div className="rounded-xl border border-[#202a35] bg-[#10161e] px-4 py-3">
      <p className="text-[11px] text-[#83909e]">{label}</p>
      <p className="mt-1 text-xl font-semibold text-[#e9eef3]">
        {value}
        <span className="ml-1 text-xs font-normal text-[#8895a4]">{suffix}</span>
      </p>
    </div>
  );
}

function ReminderItem({
  reminder,
  onToggle,
  onDelete,
}: {
  reminder: Reminder;
  onToggle: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-[#202a35] bg-[#121922] p-3.5">
      <input
        type="checkbox"
        checked={reminder.isCompleted}
        onChange={onToggle}
        aria-label={`${reminder.title}を完了にする`}
        className="mt-1 size-4 shrink-0 accent-[#70e1b5]"
      />
      <div className="min-w-0 flex-1">
        <p
          className={`text-sm font-medium leading-5 ${
            reminder.isCompleted ? "text-[#73808e] line-through" : "text-[#dce4eb]"
          }`}
        >
          {reminder.title}
        </p>
        <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[#8492a1]">
          <ClockIcon />
          {formatReminderDate(reminder.remindAt)}
        </p>
      </div>
      <button
        onClick={onDelete}
        className="grid size-7 shrink-0 place-items-center rounded-md text-[#718091] transition hover:bg-[#392329] hover:text-[#ffaaa8]"
        aria-label={`${reminder.title}を削除`}
      >
        <TrashIcon />
      </button>
    </li>
  );
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-xl border border-dashed border-[#293541] px-4 py-8 text-center">
      <p className="text-sm font-medium text-[#b7c1ca]">{title}</p>
      <p className="mx-auto mt-1.5 max-w-xs text-xs leading-5 text-[#788695]">{description}</p>
    </div>
  );
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-5">
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17" />
    </svg>
  );
}

function PulseIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-4">
      <path d="M2 10h3l2-5 4 10 2-5h5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-4">
      <path d="m4 10 4 4 8-8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="10" cy="10" r="8" />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-3.5">
      <path d="M3 8h9m-4-4 4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4">
      <path d="M10 4v12M4 10h12" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-4">
      <path d="m5 5 10 10M15 5 5 15" strokeLinecap="round" />
    </svg>
  );
}

function ExternalIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4">
      <path d="M11 4h5v5M16 4 9 11" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14 11v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4" strokeLinecap="round" />
    </svg>
  );
}

function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      className={`size-4 ${spinning ? "animate-spin" : ""}`}
    >
      <path
        d="M16 8a6.2 6.2 0 0 0-10.6-2L4 7.5M4 4.5v3h3M4 12a6.2 6.2 0 0 0 10.6 2l1.4-1.5m0 3v-3h-3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className="size-3.5">
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.5V8l2.5 1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4">
      <path d="M4 6h12M8 6V4h4v2m2 0-.7 10H6.7L6 6m2.5 3v4m3-4v4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
