"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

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

type DashboardView = "news" | "archive" | "reminders" | "settings";
type ArchiveRegion = "ALL" | NewsArticle["region"];
type SettingsData = {
  totalArticles: number;
  archiveArticles: number;
  notifications: {
    importantNewsEnabled: boolean;
    dailyReminderEnabled: boolean;
  };
};
type MaintenanceAction = "cleanup" | "reprocess";
type NotificationKey = "importantNewsEnabled" | "dailyReminderEnabled";

const REGION_TABS = [
  { value: "JP", label: "日本のセキュリティ" },
  { value: "GLOBAL", label: "海外のセキュリティ" },
  { value: "DOMESTIC", label: "国内の重要ニュース" },
] as const;

const NAV_ITEMS: { href: string; view: DashboardView; label: string }[] = [
  { href: "/", view: "news", label: "ニュース" },
  { href: "/archive", view: "archive", label: "重要アーカイブ" },
  { href: "/reminders", view: "reminders", label: "学習メモ" },
  { href: "/settings", view: "settings", label: "設定" },
];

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

function formatDate(value: string | null) {
  if (!value) return "日付未設定";

  return new Intl.DateTimeFormat("ja-JP", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export default function Dashboard({ view = "news" }: { view?: DashboardView }) {
  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [today, setToday] = useState("");
  const [region, setRegion] = useState<NewsArticle["region"]>("JP");
  const [archiveRegion, setArchiveRegion] = useState<ArchiveRegion>("ALL");
  const [archiveSearch, setArchiveSearch] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [sortMode, setSortMode] = useState<"importance" | "newest">("importance");
  const [selectedArticle, setSelectedArticle] = useState<NewsArticle | null>(null);
  const [title, setTitle] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fetchingNews, setFetchingNews] = useState(false);
  const [testingLine, setTestingLine] = useState(false);
  const [settingsData, setSettingsData] = useState<SettingsData | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [maintenanceAction, setMaintenanceAction] = useState<MaintenanceAction | null>(null);
  const [savingNotification, setSavingNotification] = useState<NotificationKey | null>(null);

  const visibleArticles = useMemo(() => {
    return articles
      .filter((article) => {
        if (view === "archive") {
          const matchesRegion = archiveRegion === "ALL" || article.region === archiveRegion;
          const searchText = archiveSearch.trim().toLocaleLowerCase();
          const matchesSearch =
            !searchText ||
            [article.title, article.summary, article.sourceName]
              .filter((value): value is string => Boolean(value))
              .some((value) => value.toLocaleLowerCase().includes(searchText));

          return (article.importanceScore ?? 0) >= 85 && matchesRegion && matchesSearch;
        }

        return (
          article.region === region &&
          (!unreadOnly || !article.isRead)
        );
      })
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
  }, [archiveRegion, archiveSearch, articles, region, sortMode, unreadOnly, view]);
  const openReminders = reminders.filter((reminder) => !reminder.isCompleted);
  const completedReminders = reminders.filter((reminder) => reminder.isCompleted);

  const loadSettingsStats = useCallback(async () => {
    setSettingsLoading(true);
    try {
      setSettingsData(await requestJson<SettingsData>("/api/settings"));
    } catch (statsError) {
      setError(
        statsError instanceof Error
          ? statsError.message
          : "設定情報を読み込めませんでした。",
      );
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  const loadData = useCallback(async () => {
    if (view === "settings") return;
    setLoading(true);
    setError("");

    try {
      if (view === "news" || view === "archive") {
        setArticles(await requestJson<NewsArticle[]>("/api/news"));
      } else {
        setReminders(await requestJson<Reminder[]>("/api/reminders"));
      }
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "データを読み込めませんでした。",
      );
    } finally {
      setLoading(false);
    }
  }, [view]);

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
      void loadData();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadData]);

  useEffect(() => {
    if (view !== "settings") return;
    const timer = window.setTimeout(() => void loadSettingsStats(), 0);
    return () => window.clearTimeout(timer);
  }, [loadSettingsStats, view]);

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
          remindAt: new Date().toISOString(),
          relatedNewsId: null,
        }),
      });
      setTitle("");
      setNotice("学習メモを追加しました。");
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
      if (view === "settings") {
        await loadSettingsStats();
      } else {
        await loadData();
      }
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

  async function runMaintenance(action: MaintenanceAction) {
    setMaintenanceAction(action);
    setError("");
    setNotice("");

    try {
      if (action === "cleanup") {
        const result = await requestJson<{ deleted: number }>("/api/settings", {
          method: "POST",
          body: JSON.stringify({ action }),
        });
        await Promise.all([loadData(), loadSettingsStats()]);
        setNotice(`保存ルールに従って${result.deleted}件の記事を削除しました。`);
      } else {
        const result = await requestJson<{
          processed: number;
          errors: { source: string; message: string }[];
        }>("/api/settings", {
          method: "POST",
          body: JSON.stringify({ action }),
        });
        await Promise.all([loadData(), loadSettingsStats()]);
        setNotice(`未翻訳・未採点記事を${result.processed}件再処理しました。`);
        if (result.errors.length > 0) {
          setError(
            result.errors
              .map((item) => `${item.source}（${item.message}）`)
              .join("、"),
          );
        }
      }
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "メンテナンス処理に失敗しました。",
      );
    } finally {
      setMaintenanceAction(null);
    }
  }

  async function testLineNotification() {
    setTestingLine(true);
    setError("");
    setNotice("");

    try {
      await requestJson<{ sent: boolean }>("/api/line/test", { method: "POST" });
      setNotice("LINEにテスト通知を送信しました。");
    } catch (testError) {
      setError(
        testError instanceof Error
          ? testError.message
          : "LINE通知テストに失敗しました。",
      );
    } finally {
      setTestingLine(false);
    }
  }

  async function updateNotificationPreference(
    key: NotificationKey,
    enabled: boolean,
  ) {
    if (!settingsData || savingNotification) return;
    const notifications = { ...settingsData.notifications, [key]: enabled };
    setSavingNotification(key);
    setError("");

    try {
      const result = await requestJson<{ notifications: SettingsData["notifications"] }>(
        "/api/settings",
        {
          method: "POST",
          body: JSON.stringify({
            action: "notifications",
            ...notifications,
          }),
        },
      );
      setSettingsData({ ...settingsData, notifications: result.notifications });
      setNotice("通知設定を保存しました。");
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "通知設定を保存できませんでした。",
      );
    } finally {
      setSavingNotification(null);
    }
  }

  async function prepareNewsReminder(article: NewsArticle) {
    setSaving(true);
    setError("");
    setNotice("");

    try {
      await requestJson<Reminder>("/api/reminders", {
        method: "POST",
        body: JSON.stringify({
          title: `「${article.title}」を復習`,
          remindAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          relatedNewsId: article.id,
        }),
      });
      setSelectedArticle(null);
      setNotice("復習メモを追加しました。");
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "リマインダーを追加できませんでした。",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="app-shell mx-auto min-h-screen w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-7 lg:px-10">
      <header className="mb-6 flex flex-col gap-5 border-b border-[#202a35] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f1f5f8] sm:text-[30px]">
            Securityニュース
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
              今日の日付
            </p>
            <p className="mt-0.5 text-sm font-medium text-[#dce4eb]">{today}</p>
          </div>
        </div>
      </header>

      <nav
        aria-label="メインナビゲーション"
        className="mb-7 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
      >
        {NAV_ITEMS.map((item) => (
          <Link
            key={item.view}
            href={item.href}
            aria-current={view === item.view ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center rounded-xl border px-4 py-2.5 text-sm font-semibold transition sm:min-w-36 ${
              view === item.view
                ? "border-[#396151] bg-[#173128] text-[#9de8c5]"
                : "border-[#202a35] bg-[#10161e] text-[#9aa6b3] hover:border-[#394754] hover:text-[#e8edf2]"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <div className="mb-5">
        <h2 className="text-xl font-semibold text-[#edf2f6]">
          {NAV_ITEMS.find((item) => item.view === view)?.label}
        </h2>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start justify-between gap-4 rounded-xl border border-[#633b42] bg-[#281b21] px-4 py-3 text-sm text-[#ffc3c1]"
        >
          <span>{error}</span>
          <button
            className="shrink-0 text-xs font-semibold text-[#ffd9d6] underline underline-offset-4"
            onClick={() =>
              view === "settings" ? void loadSettingsStats() : void loadData()
            }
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

      <div className="space-y-6">
        {(view === "news" || view === "archive") && (
        <section className="min-w-0 rounded-2xl border border-[#202a35] bg-[#10161e]/90 p-4 sm:p-6">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-[#edf2f6]">
                {view === "archive" ? "重要アーカイブ" : "セキュリティニュース"}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-[#778596]">
                {visibleArticles.length} 件
              </span>
              {view === "news" && (
                <button
                  onClick={() => void fetchLatestNews()}
                  disabled={fetchingNews}
                  className="flex h-10 items-center justify-center gap-2 rounded-lg border border-[#315c4d] bg-[#173128] px-3 text-xs font-semibold text-[#9de8c5] transition hover:border-[#4a8d70] hover:bg-[#1c3b2e] disabled:cursor-wait disabled:opacity-60"
                >
                  <RefreshIcon spinning={fetchingNews} />
                  {fetchingNews ? "取得中…" : "最新ニュースを取得"}
                </button>
              )}
            </div>
          </div>

          {view === "news" ? (
            <div className="mb-5 space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                {REGION_TABS.map(({ value, label }) => (
                  <button
                    key={value}
                    onClick={() => setRegion(value)}
                    className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                      region === value
                        ? "border-[#396151] bg-[#203c35] text-[#8de8c1] shadow-sm"
                        : "border-[#27323e] bg-[#0b1016] text-[#8491a0] hover:text-[#e8edf2]"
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
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  className="flex rounded-lg border border-[#27323e] bg-[#0b1016] p-1"
                  aria-label="ニュースの並び順"
                >
                  <button
                    onClick={() => setSortMode("importance")}
                    aria-pressed={sortMode === "importance"}
                    className={`min-h-9 rounded-md px-3 py-2 text-xs font-medium transition ${
                      sortMode === "importance"
                        ? "bg-[#25313b] text-[#e2e9ef]"
                        : "text-[#8491a0] hover:text-[#e8edf2]"
                    }`}
                  >
                    重要度順
                  </button>
                  <button
                    onClick={() => setSortMode("newest")}
                    aria-pressed={sortMode === "newest"}
                    className={`min-h-9 rounded-md px-3 py-2 text-xs font-medium transition ${
                      sortMode === "newest"
                        ? "bg-[#25313b] text-[#e2e9ef]"
                        : "text-[#8491a0] hover:text-[#e8edf2]"
                    }`}
                  >
                    新着順
                  </button>
                </div>
                <button
                  onClick={() => setUnreadOnly((current) => !current)}
                  aria-pressed={unreadOnly}
                  className={`min-h-10 rounded-lg border px-4 py-2 text-xs font-semibold transition ${
                    unreadOnly
                      ? "border-[#396151] bg-[#173128] text-[#9de8c5]"
                      : "border-[#27323e] bg-[#0b1016] text-[#9aa6b3] hover:text-white"
                  }`}
                >
                  未読のみ
                </button>
              </div>
            </div>
          ) : (
            <div className="mb-5 space-y-3">
              <div className="grid gap-2 sm:grid-cols-4">
                {(["ALL", "JP", "GLOBAL", "DOMESTIC"] as const).map((value) => {
                  const label =
                    value === "ALL"
                      ? "すべて"
                      : REGION_TABS.find((tab) => tab.value === value)?.label ?? value;
                  const count =
                    value === "ALL"
                      ? articles.filter((item) => (item.importanceScore ?? 0) >= 85).length
                      : articles.filter(
                          (item) => item.region === value && (item.importanceScore ?? 0) >= 85,
                        ).length;

                  return (
                    <button
                      key={value}
                      onClick={() => setArchiveRegion(value)}
                      aria-pressed={archiveRegion === value}
                      className={`min-h-11 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                        archiveRegion === value
                          ? "border-[#684247] bg-[#331f25] text-[#ffaaa8]"
                          : "border-[#27323e] bg-[#0b1016] text-[#8491a0] hover:text-[#e8edf2]"
                      }`}
                    >
                      {label} <span className="ml-1 opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  type="search"
                  value={archiveSearch}
                  onChange={(event) => setArchiveSearch(event.target.value)}
                  placeholder="キーワードで検索"
                  aria-label="重要アーカイブを検索"
                  className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#27323e] bg-[#0b1016] px-3 text-sm text-[#e8edf2] outline-none placeholder:text-[#657282] focus:border-[#4a8d70]"
                />
                <div
                  className="flex shrink-0 rounded-lg border border-[#27323e] bg-[#0b1016] p-1"
                  aria-label="アーカイブの並び順"
                >
                  <button
                    onClick={() => setSortMode("importance")}
                    aria-pressed={sortMode === "importance"}
                    className={`min-h-9 rounded-md px-3 py-2 text-xs font-medium transition ${
                      sortMode === "importance"
                        ? "bg-[#25313b] text-[#e2e9ef]"
                        : "text-[#8491a0] hover:text-[#e8edf2]"
                    }`}
                  >
                    重要度順
                  </button>
                  <button
                    onClick={() => setSortMode("newest")}
                    aria-pressed={sortMode === "newest"}
                    className={`min-h-9 rounded-md px-3 py-2 text-xs font-medium transition ${
                      sortMode === "newest"
                        ? "bg-[#25313b] text-[#e2e9ef]"
                        : "text-[#8491a0] hover:text-[#e8edf2]"
                    }`}
                  >
                    新着順
                  </button>
                </div>
              </div>
            </div>
          )}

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
              title={
                loading
                  ? "読み込み中…"
                  : view === "archive"
                    ? "重要度85以上の記事がありません"
                    : "ニュースがありません"
              }
              description={
                view === "archive"
                  ? "重要度85以上の記事はここに保存されます。"
                  : "最新ニュースを取得すると記事が表示されます。"
              }
            />
          )}
        </section>
        )}

        {view === "reminders" && (
        <aside className="rounded-2xl border border-[#202a35] bg-[#10161e]/90 p-4 sm:p-6">
          <div className="mb-5">
            <div className="flex items-end justify-between gap-3">
              <h2 className="text-lg font-semibold text-[#edf2f6]">学習メモ</h2>
              <span className="text-sm text-[#778596]">未完了 {openReminders.length} 件</span>
            </div>
          </div>

          <form
            onSubmit={addReminder}
            className="mb-6 flex flex-col gap-3 rounded-xl border border-[#28333f] bg-[#0d131a] p-4 sm:flex-row"
          >
            <label
              htmlFor="reminder-title"
              className="sr-only"
            >
              学習メモのタイトル
            </label>
            <input
              id="reminder-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              required
              maxLength={300}
              placeholder="例: パスワード管理の基本を復習する"
              className="h-12 w-full min-w-0 flex-1 rounded-lg border border-[#28333f] bg-[#111922] px-4 text-base text-[#e8edf2] outline-none placeholder:text-[#657282] focus:border-[#4a8d70]"
            />
            <button
              type="submit"
              disabled={saving}
              className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#70e1b5] px-5 text-sm font-semibold text-[#0b1712] transition hover:bg-[#8debc4] disabled:cursor-wait disabled:opacity-60"
            >
              <PlusIcon />
              {saving ? "追加中…" : "メモを追加"}
            </button>
          </form>

          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#96a3b1]">メモ一覧</h3>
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
            title="学習メモはまだありません"
              description="思いついた学びをメモしておきましょう。"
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
        )}

        {view === "settings" && (
          <section className="rounded-2xl border border-[#202a35] bg-[#10161e]/90 p-4 sm:p-6">
            <div className="mb-6">
              <h3 className="text-lg font-semibold text-[#edf2f6]">通知と更新</h3>
              <p className="mt-1 text-sm text-[#8895a4]">
                ニュースの取得とLINE通知を管理できます。
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <button
                onClick={() => void fetchLatestNews()}
                disabled={fetchingNews}
                className="min-h-12 rounded-lg border border-[#315c4d] bg-[#173128] px-4 py-3 text-sm font-semibold text-[#9de8c5] transition hover:bg-[#1c3b2e] disabled:cursor-wait disabled:opacity-60"
              >
                <span className="flex items-center justify-center gap-2">
                  <RefreshIcon spinning={fetchingNews} />
                  {fetchingNews ? "ニュースを取得中…" : "今すぐニュースを取得"}
                </span>
              </button>
              <button
                onClick={() => void testLineNotification()}
                disabled={testingLine}
                className="min-h-12 rounded-lg border border-[#315c4d] bg-[#173128] px-4 py-3 text-sm font-semibold text-[#9de8c5] transition hover:bg-[#1c3b2e] disabled:cursor-wait disabled:opacity-60"
              >
                {testingLine ? "LINE通知を送信中…" : "LINEテスト通知を送信"}
              </button>
            </div>

            <div className="mt-6 border-t border-[#202a35] pt-5">
              <h4 className="mb-3 text-sm font-semibold text-[#dce4eb]">LINE通知設定</h4>
              <div className="space-y-2">
                <NotificationOption
                  title="重要ニュース速報"
                  description="重要度90以上の新着ニュースをすぐに通知"
                  checked={settingsData?.notifications.importantNewsEnabled ?? false}
                  disabled={settingsLoading || !settingsData || savingNotification !== null}
                  saving={savingNotification === "importantNewsEnabled"}
                  onChange={(enabled) =>
                    void updateNotificationPreference("importantNewsEnabled", enabled)
                  }
                />
                <NotificationOption
                  title="毎日の確認リマインド"
                  description="毎日8時と21時にニュースと学習メモを通知"
                  checked={settingsData?.notifications.dailyReminderEnabled ?? false}
                  disabled={settingsLoading || !settingsData || savingNotification !== null}
                  saving={savingNotification === "dailyReminderEnabled"}
                  onChange={(enabled) =>
                    void updateNotificationPreference("dailyReminderEnabled", enabled)
                  }
                />
              </div>
              {settingsLoading && (
                <p className="mt-3 text-sm text-[#8895a4]">設定を読み込んでいます…</p>
              )}
            </div>

            <details className="mt-6 border-t border-[#202a35] pt-5">
              <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium text-[#83909e] hover:text-[#c5ced6]">
                詳細設定・データ管理
              </summary>
              <div className="mt-3 space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <StatCard
                    label="保存中の記事"
                    value={settingsLoading ? "…" : settingsData?.totalArticles ?? "—"}
                    suffix={settingsLoading || !settingsData ? "" : "件"}
                  />
                  <StatCard
                    label="重要アーカイブ（重要度85以上）"
                    value={settingsLoading ? "…" : settingsData?.archiveArticles ?? "—"}
                    suffix={settingsLoading || !settingsData ? "" : "件"}
                  />
                </div>
                <p className="rounded-xl border border-[#28333f] bg-[#0d131a] p-4 text-sm leading-6 text-[#b8c3cd]">
                  重要度85以上の記事は365日（最大200件まで）、通常記事は7日間保存します。
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    onClick={() => void runMaintenance("cleanup")}
                    disabled={maintenanceAction !== null}
                    className="min-h-11 rounded-lg border border-[#684247] bg-[#331f25] px-4 py-3 text-sm font-medium text-[#ffb5b1] transition hover:bg-[#40252c] disabled:cursor-wait disabled:opacity-60"
                  >
                    {maintenanceAction === "cleanup"
                      ? "整理中…"
                      : "期限切れの記事を整理"}
                  </button>
                  <button
                    onClick={() => void runMaintenance("reprocess")}
                    disabled={maintenanceAction !== null}
                    className="min-h-11 rounded-lg border border-[#315c4d] bg-[#173128] px-4 py-3 text-sm font-medium text-[#9de8c5] transition hover:bg-[#1c3b2e] disabled:cursor-wait disabled:opacity-60"
                  >
                    {maintenanceAction === "reprocess"
                      ? "再処理中…"
                      : "未翻訳・未採点の記事を再処理"}
                  </button>
                </div>
              </div>
            </details>
          </section>
        )}
      </div>

      {selectedArticle && (
        <div
          className="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-[#030609]/80 p-4 backdrop-blur-sm"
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
                ニュースの詳細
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
                  onClick={() => void prepareNewsReminder(selectedArticle)}
                  disabled={saving}
                  className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-[#70e1b5] px-4 text-sm font-semibold text-[#0b1712] transition hover:bg-[#8debc4]"
                >
                  <PlusIcon />
                  {saving ? "追加中…" : "このニュースを学習メモに追加"}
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

function StatCard({
  label,
  value,
  suffix,
}: {
  label: string;
  value: number | string;
  suffix: string;
}) {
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
    <li className="flex min-h-14 items-center gap-3 rounded-xl border border-[#202a35] bg-[#121922] px-4 py-3">
      <input
        type="checkbox"
        checked={reminder.isCompleted}
        onChange={onToggle}
        aria-label={`${reminder.title}を${reminder.isCompleted ? "未完了" : "完了"}にする`}
        className="size-5 shrink-0 accent-[#70e1b5]"
      />
      <div className="min-w-0 flex-1">
        <p
          className={`text-sm font-medium leading-5 ${
            reminder.isCompleted ? "text-[#73808e] line-through" : "text-[#dce4eb]"
          }`}
        >
          {reminder.title}
        </p>
      </div>
      <button
        onClick={onDelete}
        className="grid size-10 shrink-0 place-items-center rounded-lg text-[#718091] transition hover:bg-[#392329] hover:text-[#ffaaa8]"
        aria-label={`${reminder.title}を削除`}
      >
        <TrashIcon />
      </button>
    </li>
  );
}

function NotificationOption({
  title,
  description,
  checked,
  disabled,
  saving,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  saving: boolean;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <label className="notification-option">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-[#dce4eb]">{title}</span>
        <span className="mt-1 block text-xs leading-5 text-[#8895a4]">
          {saving ? "保存中…" : description}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
        aria-label={title}
        className="notification-toggle"
      />
    </label>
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

function TrashIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4">
      <path d="M4 6h12M8 6V4h4v2m2 0-.7 10H6.7L6 6m2.5 3v4m3-4v4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
