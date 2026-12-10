"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ARCHIVE_IMPORTANCE_THRESHOLD,
  GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD,
  isImportantArchiveArticle,
  type NewsRegion,
} from "@/lib/news-importance";

type GlossaryItem = { term: string; meaning: string };

type NewsArticle = {
  id: number;
  region: NewsRegion;
  title: string;
  summary: string | null;
  detailContent: string | null;
  aiSummary: string | null;
  glossary: GlossaryItem[];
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

type ReminderSchedule = {
  id: number;
  timeJst: string;
  enabled: boolean;
};

type ArticleChatMessage = {
  role: "user" | "assistant";
  content: string;
};

type ApiError = { error?: string };

type NewsFetchResult = {
  added: { JP: number; GLOBAL: number; DOMESTIC: number };
  ai: { enabled: boolean; processed: number };
  errors: { source: string; message: string }[];
};

type DashboardView = "news" | "archive" | "reminders" | "reminder-times" | "settings";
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
  { value: "JP", label: "日本セキュリティ / JP" },
  { value: "GLOBAL", label: "海外セキュリティ / GLOBAL" },
  { value: "DOMESTIC", label: "国内重要ニュース / DOMESTIC" },
] as const;

const NAV_ITEMS: { href: string; view: DashboardView; label: string }[] = [
  { href: "/", view: "news", label: "ニュース" },
  { href: "/archive", view: "archive", label: "重要アーカイブ" },
  { href: "/reminders", view: "reminders", label: "学習メモ" },
  { href: "/reminder-times", view: "reminder-times", label: "リマインド時間" },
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

function formatNewsTime(value: string | null) {
  if (!value) return "日付未設定";

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "日付不明";
  const elapsedMinutes = Math.floor((Date.now() - timestamp) / 60_000);
  if (elapsedMinutes >= 0 && elapsedMinutes < 60) {
    return elapsedMinutes < 1 ? "1分以内" : `${elapsedMinutes}分前`;
  }
  if (elapsedMinutes >= 0 && elapsedMinutes < 24 * 60) {
    return `${Math.max(1, Math.floor(elapsedMinutes / 60))}時間前`;
  }
  if (elapsedMinutes >= 0 && elapsedMinutes < 7 * 24 * 60) {
    return `${Math.floor(elapsedMinutes / (24 * 60))}日前`;
  }

  return new Intl.DateTimeFormat("ja-JP", {
    month: "numeric",
    day: "numeric",
    timeZone: "Asia/Tokyo",
  }).format(timestamp);
}

export default function Dashboard({ view = "news" }: { view?: DashboardView }) {
  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [reminderSchedules, setReminderSchedules] = useState<ReminderSchedule[]>([]);
  const [scheduleTime, setScheduleTime] = useState("08:00");
  const [today, setToday] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [region, setRegion] = useState<NewsArticle["region"]>("JP");
  const [archiveRegion, setArchiveRegion] = useState<ArchiveRegion>("ALL");
  const [archiveSearch, setArchiveSearch] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [sortMode, setSortMode] = useState<"importance" | "newest">("importance");
  const [selectedArticle, setSelectedArticle] = useState<NewsArticle | null>(null);
  const selectedArticleIdRef = useRef<number | null>(null);
  const chatRequestTokenRef = useRef(0);
  const [chatMessages, setChatMessages] = useState<ArticleChatMessage[]>([]);
  const [chatQuestion, setChatQuestion] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState("");
  const [glossaryQuery, setGlossaryQuery] = useState("");
  const [glossaryLookup, setGlossaryLookup] = useState<{
    term: string;
    meaning: string;
  } | null>(null);
  const [glossaryLookupError, setGlossaryLookupError] = useState("");
  const [glossaryLookupLoading, setGlossaryLookupLoading] = useState(false);
  const [title, setTitle] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [fetchingNews, setFetchingNews] = useState(false);
  const [summarizingArticleId, setSummarizingArticleId] = useState<number | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [updatingScheduleId, setUpdatingScheduleId] = useState<number | null>(null);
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

          return (
            isImportantArchiveArticle(article.region, article.importanceScore) &&
            matchesRegion &&
            matchesSearch
          );
        }

        return (
          article.region === region &&
          (!unreadOnly || !article.isRead)
        );
      })
      .sort((left, right) => {
        if (sortMode === "importance") {
          const importanceDifference =
            (right.importanceReason?.trim() ? right.importanceScore ?? 0 : 0) -
            (left.importanceReason?.trim() ? left.importanceScore ?? 0 : 0);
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
      } else if (view === "reminder-times") {
        setReminderSchedules(
          await requestJson<ReminderSchedule[]>("/api/reminder-schedules"),
        );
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
      const currentDate = new Date();
      const dateLabel = new Intl.DateTimeFormat("ja-JP", {
        month: "numeric",
        day: "numeric",
        timeZone: "Asia/Tokyo",
      }).format(currentDate);
      const weekdayLabel = new Intl.DateTimeFormat("ja-JP", {
        weekday: "short",
        timeZone: "Asia/Tokyo",
      }).format(currentDate);
      setToday(`${dateLabel}(${weekdayLabel})`);
      void loadData();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadData]);

  useEffect(() => {
    if (!menuOpen) return;

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  useEffect(() => {
    if (view !== "settings") return;
    const timer = window.setTimeout(() => void loadSettingsStats(), 0);
    return () => window.clearTimeout(timer);
  }, [loadSettingsStats, view]);

  useEffect(() => {
    if (!selectedArticle) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        chatRequestTokenRef.current += 1;
        selectedArticleIdRef.current = null;
        setSelectedArticle(null);
        setChatLoading(false);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedArticle]);

  async function markAsRead(article: NewsArticle) {
    chatRequestTokenRef.current += 1;
    selectedArticleIdRef.current = article.id;
    setChatMessages([]);
    setChatQuestion("");
    setChatError("");
    setChatLoading(false);
    setGlossaryQuery("");
    setGlossaryLookup(null);
    setGlossaryLookupError("");
    setGlossaryLookupLoading(false);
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
        setNotice(`未翻訳・未採点の記事を${result.processed}件再処理しました。`);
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
      chatRequestTokenRef.current += 1;
      selectedArticleIdRef.current = null;
      setSelectedArticle(null);
      setChatLoading(false);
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

  async function lookupGlossaryTerm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = glossaryQuery.trim();
    if (!term) return;

    setGlossaryLookupLoading(true);
    setGlossaryLookupError("");
    setGlossaryLookup(null);
    try {
      const result = await requestJson<{ term: string; meaning: string }>(
        "/api/glossary/define",
        {
          method: "POST",
          body: JSON.stringify({ term }),
        },
      );
      setGlossaryLookup(result);
    } catch (lookupError) {
      setGlossaryLookupError(
        lookupError instanceof Error
          ? lookupError.message
          : "用語を調べられませんでした。",
      );
    } finally {
      setGlossaryLookupLoading(false);
    }
  }

  async function sendArticleQuestion(question: string) {
    const article = selectedArticle;
    const trimmedQuestion = question.trim();
    if (!article || !trimmedQuestion || chatLoading) return;

    const conversation = [
      ...chatMessages,
      { role: "user" as const, content: trimmedQuestion },
    ].slice(-8);
    const requestToken = ++chatRequestTokenRef.current;
    setChatMessages(conversation);
    setChatQuestion("");
    setChatError("");
    setChatLoading(true);
    try {
      const result = await requestJson<{ answer: string }>(
        `/api/articles/${article.id}/chat`,
        {
          method: "POST",
          body: JSON.stringify({ messages: conversation }),
        },
      );
      if (
        selectedArticleIdRef.current === article.id &&
        chatRequestTokenRef.current === requestToken
      ) {
        setChatMessages((current) =>
          [...current, { role: "assistant" as const, content: result.answer }].slice(-8),
        );
      }
    } catch (chatRequestError) {
      if (
        selectedArticleIdRef.current === article.id &&
        chatRequestTokenRef.current === requestToken
      ) {
        setChatError(
          chatRequestError instanceof Error
            ? chatRequestError.message
            : "記事について回答できませんでした。",
        );
      }
    } finally {
      if (chatRequestTokenRef.current === requestToken) setChatLoading(false);
    }
  }

  function submitArticleQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendArticleQuestion(chatQuestion);
  }

  async function generateArticleSummary(article: NewsArticle) {
    setSummarizingArticleId(article.id);
    setError("");
    setNotice("");
    try {
      const generated = await requestJson<{
        aiSummary: string;
        glossary: GlossaryItem[];
      }>(`/api/articles/${article.id}/summarize`, { method: "POST" });
      setSelectedArticle((current) =>
        current?.id === article.id ? { ...current, ...generated } : current,
      );
      setArticles((current) =>
        current.map((item) =>
          item.id === article.id ? { ...item, ...generated } : item,
        ),
      );
      setNotice("AI要約と用語メモを生成しました。");
    } catch (summaryError) {
      setError(
        summaryError instanceof Error
          ? summaryError.message
          : "AI要約を生成できませんでした。",
      );
    } finally {
      setSummarizingArticleId(null);
    }
  }

  async function addReminderSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingSchedule(true);
    setError("");
    try {
      const schedule = await requestJson<ReminderSchedule>("/api/reminder-schedules", {
        method: "POST",
        body: JSON.stringify({ timeJst: scheduleTime }),
      });
      setReminderSchedules((current) =>
        [...current, schedule].sort((left, right) =>
          left.timeJst.localeCompare(right.timeJst),
        ),
      );
      setNotice(`${schedule.timeJst} のリマインド時間を追加しました。`);
    } catch (scheduleError) {
      setError(
        scheduleError instanceof Error
          ? scheduleError.message
          : "リマインド時間を追加できませんでした。",
      );
    } finally {
      setSavingSchedule(false);
    }
  }

  async function toggleReminderSchedule(schedule: ReminderSchedule) {
    setUpdatingScheduleId(schedule.id);
    setError("");
    try {
      const updated = await requestJson<ReminderSchedule>(
        `/api/reminder-schedules/${schedule.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ enabled: !schedule.enabled }),
        },
      );
      setReminderSchedules((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (scheduleError) {
      setError(
        scheduleError instanceof Error
          ? scheduleError.message
          : "リマインド時間を更新できませんでした。",
      );
    } finally {
      setUpdatingScheduleId(null);
    }
  }

  async function deleteReminderSchedule(schedule: ReminderSchedule) {
    setUpdatingScheduleId(schedule.id);
    setError("");
    try {
      await requestJson(`/api/reminder-schedules/${schedule.id}`, {
        method: "DELETE",
      });
      setReminderSchedules((current) =>
        current.filter((item) => item.id !== schedule.id),
      );
      setNotice(`${schedule.timeJst} のリマインド時間を削除しました。`);
    } catch (scheduleError) {
      setError(
        scheduleError instanceof Error
          ? scheduleError.message
          : "リマインド時間を削除できませんでした。",
      );
    } finally {
      setUpdatingScheduleId(null);
    }
  }

  return (
    <main className="app-shell mx-auto min-h-screen w-full max-w-[1440px] px-4 pb-12 pt-6 sm:px-7 lg:px-10">
      <header className="app-header">
        <button
          type="button"
          className="menu-trigger"
          aria-label="メニューを開く"
          aria-expanded={menuOpen}
          aria-controls="app-navigation-drawer"
          onClick={() => setMenuOpen(true)}
        >
          <MenuIcon />
        </button>
        <h1>Securityニュース</h1>
        <time className="header-date">{today}</time>
      </header>

      {menuOpen && (
        <div
          className="drawer-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setMenuOpen(false);
          }}
        >
          <aside
            id="app-navigation-drawer"
            className="app-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="メニュー"
          >
            <div className="drawer-heading">
              <span>メニュー</span>
              <button
                type="button"
                className="drawer-close"
                aria-label="メニューを閉じる"
                onClick={() => setMenuOpen(false)}
              >
                <CloseIcon />
              </button>
            </div>
            <nav aria-label="画面メニュー">
              {NAV_ITEMS.map((item) => (
                <Link
                  key={item.view}
                  href={item.href}
                  aria-current={view === item.view ? "page" : undefined}
                  className="drawer-link"
                  onClick={() => setMenuOpen(false)}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {view === "news" && (
        <nav className="category-tabs" aria-label="ニュースカテゴリ">
          {REGION_TABS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => setRegion(value)}
              className="category-tab"
              aria-pressed={region === value}
            >
              <span>{label}</span>
              <span className="category-count">
                {articles.filter((item) => item.region === value).length}
              </span>
            </button>
          ))}
        </nav>
      )}

      {view !== "news" && (
        <div className="view-heading">
          <h2>{NAV_ITEMS.find((item) => item.view === view)?.label}</h2>
        </div>
      )}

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
          <section className="content-panel min-w-0">
          <div className="feed-toolbar">
            <span>{visibleArticles.length} 件</span>
            {view === "news" && (
              <button
                onClick={() => void fetchLatestNews()}
                disabled={fetchingNews}
                aria-label={fetchingNews ? "ニュースを取得中" : "最新ニュースを取得"}
                className="refresh-button"
              >
                <RefreshIcon spinning={fetchingNews} />
                <span>{fetchingNews ? "取得中…" : "更新"}</span>
              </button>
            )}
          </div>

          {view === "news" ? (
            <div className="feed-controls">
              <div
                className="segmented-control"
                role="group"
                aria-label="ニュースの並び順"
              >
                <button
                  onClick={() => setSortMode("importance")}
                  aria-pressed={sortMode === "importance"}
                >
                  重要度順
                </button>
                <button
                  onClick={() => setSortMode("newest")}
                  aria-pressed={sortMode === "newest"}
                >
                  新着順
                </button>
              </div>
              <button
                onClick={() => setUnreadOnly((current) => !current)}
                aria-pressed={unreadOnly}
                className="unread-filter"
              >
                未読のみ
              </button>
            </div>
          ) : (
            <div className="archive-filters">
              <div className="archive-categories">
                {(["ALL", "JP", "GLOBAL", "DOMESTIC"] as const).map((value) => {
                  const label =
                    value === "ALL"
                      ? "すべて"
                      : REGION_TABS.find((tab) => tab.value === value)?.label ?? value;
                  const count =
                    value === "ALL"
                      ? articles.filter((item) =>
                          isImportantArchiveArticle(item.region, item.importanceScore),
                        ).length
                      : articles.filter(
                          (item) =>
                            item.region === value &&
                            isImportantArchiveArticle(item.region, item.importanceScore),
                        ).length;

                  return (
                    <button
                      key={value}
                      onClick={() => setArchiveRegion(value)}
                      aria-pressed={archiveRegion === value}
                      className="archive-category"
                    >
                      {label} <span>{count}</span>
                    </button>
                  );
                })}
              </div>
              <div className="archive-search-row">
                <input
                  type="search"
                  value={archiveSearch}
                  onChange={(event) => setArchiveSearch(event.target.value)}
                  placeholder="キーワードで検索"
                  aria-label="重要アーカイブを検索"
                  className="archive-search"
                />
                <div
                  className="segmented-control"
                  role="group"
                  aria-label="アーカイブの並び順"
                >
                  <button
                    onClick={() => setSortMode("importance")}
                    aria-pressed={sortMode === "importance"}
                  >
                    重要度順
                  </button>
                  <button
                    onClick={() => setSortMode("newest")}
                    aria-pressed={sortMode === "newest"}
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
            <div className="feed-list">
              {visibleArticles.map((article) => (
                <article
                  key={article.id}
                  className="feed-item"
                >
                  <button
                    type="button"
                    onClick={() => void markAsRead(article)}
                    className="feed-link"
                  >
                    <span className="feed-title">{article.title}</span>
                    <span className="feed-meta">
                      <span>{article.sourceName || "出典未設定"}</span>
                      <span>{formatNewsTime(article.publishedAt)}</span>
                      {article.importanceReason?.trim() &&
                      isImportantArchiveArticle(article.region, article.importanceScore) ? (
                        <span className="score-chip">
                          重要度 {article.importanceScore}
                        </span>
                      ) : (
                        <span className="score-value">
                          重要度{" "}
                          {article.importanceReason?.trim() &&
                          article.importanceScore !== null
                            ? article.importanceScore
                            : "未採点"}
                        </span>
                      )}
                    </span>
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState
              title={
                loading
                  ? "読み込み中…"
                  : view === "archive"
                    ? "重要記事はまだありません"
                    : "ニュースがありません"
              }
              description={
                view === "archive"
                  ? `国内${ARCHIVE_IMPORTANCE_THRESHOLD}以上・海外${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}以上の記事がここに保存されます。`
                  : "最新ニュースを取得すると記事が表示されます。"
              }
            />
          )}
        </section>
        )}

        {view === "reminders" && (
        <aside className="content-panel">
          <div className="memo-header">
            <div className="flex items-end justify-between gap-3">
              <span className="text-sm text-[#778596]">未完了 {openReminders.length} 件</span>
            </div>
          </div>

          <form
            onSubmit={addReminder}
            className="memo-form"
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
              className="memo-input"
            />
            <button
              type="submit"
              disabled={saving}
              className="memo-add"
            >
              <PlusIcon />
              {saving ? "追加中…" : "メモを追加"}
            </button>
          </form>

          {openReminders.length ? (
            <ul className="memo-list">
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
              <ul className="memo-list">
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
          <section className="content-panel settings-panel">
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
              <Link
                href="/reminder-times"
                className="flex min-h-12 items-center justify-center rounded-lg border border-[#35414d] px-4 py-3 text-sm font-semibold text-[#cbd4dc] transition hover:bg-[#1a242e]"
              >
                リマインド時間を管理
              </Link>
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
                  description="全体のON/OFF。個別の時刻は「リマインド時間」で管理"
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
                    label={`重要アーカイブ（国内${ARCHIVE_IMPORTANCE_THRESHOLD}以上・海外${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}以上）`}
                    value={settingsLoading ? "…" : settingsData?.archiveArticles ?? "—"}
                    suffix={settingsLoading || !settingsData ? "" : "件"}
                  />
                </div>
                <p className="retention-note">
                  {`重要アーカイブは国内${ARCHIVE_IMPORTANCE_THRESHOLD}以上・海外${GLOBAL_ARCHIVE_IMPORTANCE_THRESHOLD}以上を365日（最大200件まで）保存し、それ以外は7日で整理します。`}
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
                      : "未翻訳・未採点の記事を再処理（最大20件）"}
                  </button>
                </div>
              </div>
            </details>
          </section>
        )}

        {view === "reminder-times" && (
          <section className="content-panel">
            <div className="mb-6">
              <h3 className="text-lg font-semibold text-[#edf2f6]">リマインド時間</h3>
              <p className="mt-1 text-sm text-[#8895a4]">
                日本時間（JST）の時刻ごとに通知を設定できます。Vercel Hobbyでは実行時刻が最大約59分ずれるため、設定時刻から最大約2時間以内に通知されます。設定画面の「毎日の確認リマインド」がOFFの場合、時刻がONでも通知されません。
              </p>
            </div>
            <form
              onSubmit={addReminderSchedule}
              className="flex flex-col gap-3 border-b border-[#202a35] pb-5 sm:flex-row sm:items-end"
            >
              <label className="flex flex-1 flex-col gap-2 text-sm font-medium text-[#cbd4dc]">
                新しいリマインド時間
                <input
                  type="time"
                  value={scheduleTime}
                  onChange={(event) => setScheduleTime(event.target.value)}
                  required
                  className="min-h-11 rounded-lg border border-[#35414d] bg-[#111820] px-3 text-base"
                />
              </label>
              <button
                type="submit"
                disabled={savingSchedule}
                className="min-h-11 rounded-lg bg-[#70e1b5] px-5 text-sm font-semibold text-[#0b1712] disabled:opacity-60"
              >
                {savingSchedule ? "追加中…" : "時間を追加"}
              </button>
            </form>
            {loading ? (
              <p className="py-6 text-sm text-[#8895a4]">時刻を読み込んでいます…</p>
            ) : reminderSchedules.length > 0 ? (
              <ul className="divide-y divide-[#202a35]">
                {reminderSchedules.map((schedule) => (
                  <li
                    key={schedule.id}
                    className="flex min-h-[76px] items-center justify-between gap-4 py-3"
                  >
                    <span className="text-3xl font-medium tabular-nums text-[#243247]">
                      {schedule.timeJst}
                    </span>
                    <div className="flex items-center gap-4">
                      <label className="flex items-center gap-2 text-sm text-[#53647a]">
                        <input
                          type="checkbox"
                          checked={schedule.enabled}
                          disabled={updatingScheduleId === schedule.id}
                          onChange={() => void toggleReminderSchedule(schedule)}
                          aria-label={`${schedule.timeJst}を${schedule.enabled ? "OFF" : "ON"}にする`}
                        />
                        {schedule.enabled ? "ON" : "OFF"}
                      </label>
                      <button
                        type="button"
                        disabled={updatingScheduleId === schedule.id}
                        onClick={() => void deleteReminderSchedule(schedule)}
                        className="min-h-10 rounded-lg px-3 text-sm text-[#a64b56] hover:bg-[#f8e9eb] disabled:opacity-50"
                      >
                        削除
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-6 text-sm text-[#8895a4]">
                登録された時刻はありません。時刻を追加してください。
              </p>
            )}
          </section>
        )}
      </div>

      {selectedArticle && (
        <div
          className="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-[#030609]/80 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              chatRequestTokenRef.current += 1;
              selectedArticleIdRef.current = null;
              setSelectedArticle(null);
              setChatLoading(false);
            }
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
                onClick={() => {
                  chatRequestTokenRef.current += 1;
                  selectedArticleIdRef.current = null;
                  setSelectedArticle(null);
                  setChatLoading(false);
                }}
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
                <span>{formatNewsTime(selectedArticle.publishedAt)}</span>
                <span>
                  重要度{" "}
                  {selectedArticle.importanceReason?.trim() &&
                  selectedArticle.importanceScore !== null
                    ? selectedArticle.importanceScore
                    : "未採点"}
                </span>
              </div>
              <h2
                id="article-title"
                className="text-xl font-semibold leading-8 text-[#f0f4f7] sm:text-2xl"
              >
                {selectedArticle.title}
              </h2>
              <section className="article-detail-section ai-summary-section">
                {selectedArticle.aiSummary ? (
                  <>
                    <h3>AI要点まとめ</h3>
                    <p>{selectedArticle.aiSummary}</p>
                  </>
                ) : (
                  <>
                    <h3>AI要点まとめ</h3>
                    <p>AI要約と用語メモはまだ生成されていません。</p>
                    <button
                      type="button"
                      onClick={() => void generateArticleSummary(selectedArticle)}
                      disabled={summarizingArticleId === selectedArticle.id}
                      className="mt-3 min-h-10 rounded-lg bg-[#70e1b5] px-4 text-sm font-semibold text-[#0b1712] disabled:cursor-wait disabled:opacity-60"
                    >
                      {summarizingArticleId === selectedArticle.id
                        ? "AI要約・用語メモを生成中…"
                        : "AI要約・用語メモを生成する"}
                    </button>
                  </>
                )}
              </section>
              {selectedArticle.aiSummary && (
                <section className="article-detail-section glossary-section">
                  <h3>このニュースの用語メモ</h3>
                  {selectedArticle.glossary?.length ? (
                    <dl className="glossary-list">
                      {selectedArticle.glossary.map(({ term, meaning }) => (
                        <div className="glossary-item" key={term}>
                          <dt>{term}</dt>
                          <dd>{meaning}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="glossary-empty">記事から専門用語は抽出されていません。</p>
                  )}
                </section>
              )}
              <section className="article-detail-section rss-summary-section">
                <h3>元のRSS概要文</h3>
                <p>
                  {selectedArticle.summary ||
                    selectedArticle.detailContent ||
                    "元記事から取得した概要文はありません。"}
                </p>
              </section>
              <form className="glossary-lookup" onSubmit={lookupGlossaryTerm}>
                <label htmlFor="glossary-term">用語をその場で調べる</label>
                <div className="glossary-lookup-controls">
                  <input
                    id="glossary-term"
                    value={glossaryQuery}
                    onChange={(event) => setGlossaryQuery(event.target.value)}
                    maxLength={80}
                    required
                    placeholder="分からない用語を入力"
                  />
                  <button type="submit" disabled={glossaryLookupLoading}>
                    {glossaryLookupLoading ? "調べています…" : "解説"}
                  </button>
                </div>
                {glossaryLookupError && (
                  <p className="glossary-lookup-error" role="alert">
                    {glossaryLookupError}
                  </p>
                )}
                {glossaryLookup && (
                  <p className="glossary-lookup-result" role="status">
                    <strong>{glossaryLookup.term}:</strong> {glossaryLookup.meaning}
                  </p>
                )}
              </form>
              <section className="article-detail-section" aria-labelledby="article-chat-heading">
                <h3 id="article-chat-heading">この記事についてAIに質問</h3>
                <div
                  aria-live="polite"
                  className="mb-4 flex max-h-80 flex-col gap-3 overflow-y-auto rounded-lg border border-[#dce5ef] bg-[#f7f9fc] p-3"
                >
                  {chatMessages.length === 0 && (
                    <p className="text-sm leading-6 text-[#748399]">
                      記事の内容や用語、背景について質問できます。
                    </p>
                  )}
                  {chatMessages.map((message, index) => (
                    <div
                      key={`${index}-${message.role}`}
                      className={`max-w-[90%] whitespace-pre-line rounded-lg px-3 py-2 text-sm leading-6 ${
                        message.role === "user"
                          ? "self-end bg-[#e5eff9] text-[#31577d]"
                          : "self-start border border-[#e1e8f0] bg-white text-[#3d4c60]"
                      }`}
                    >
                      <span className="mb-1 block text-xs font-semibold text-[#748399]">
                        {message.role === "user" ? "あなた" : "AI"}
                      </span>
                      {message.content}
                    </div>
                  ))}
                  {chatLoading && (
                    <p className="self-start text-sm text-[#748399]" role="status">
                      AIが回答を作成しています…
                    </p>
                  )}
                </div>
                {chatError && (
                  <p className="mb-3 text-sm text-[#a64b56]" role="alert">
                    {chatError}
                  </p>
                )}
                <div className="mb-3 flex flex-wrap gap-2">
                  {[
                    "この記事をわかりやすく解説して",
                    "影響や背景を教えて",
                    "押さえるべき対策を教えて",
                  ].map((question) => (
                    <button
                      key={question}
                      type="button"
                      disabled={chatLoading}
                      onClick={() => void sendArticleQuestion(question)}
                      className="min-h-9 rounded-full border border-[#dce5ef] bg-white px-3 text-xs font-medium text-[#426d9b] hover:bg-[#edf4fb] disabled:opacity-50"
                    >
                      {question}
                    </button>
                  ))}
                </div>
                <form onSubmit={submitArticleQuestion} className="flex gap-2">
                  <input
                    value={chatQuestion}
                    onChange={(event) => setChatQuestion(event.target.value)}
                    maxLength={1_200}
                    placeholder="この記事について質問する"
                    aria-label="記事について質問する"
                    className="min-h-11 min-w-0 flex-1 rounded-lg border border-[#dce5ef] bg-white px-3 text-sm text-[#243247]"
                    required
                  />
                  <button
                    type="submit"
                    disabled={chatLoading || !chatQuestion.trim()}
                    className="min-h-11 rounded-lg bg-[#eaf2fb] px-4 text-sm font-semibold text-[#426d9b] disabled:opacity-50"
                  >
                    送信
                  </button>
                </form>
              </section>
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
                  元記事をブラウザで開く <ExternalIcon />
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
    <li className="memo-item">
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
    <div className="empty-state">
      <p className="text-sm font-medium text-[#b7c1ca]">{title}</p>
      <p className="mx-auto mt-1.5 max-w-xs text-xs leading-5 text-[#788695]">{description}</p>
    </div>
  );
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-5">
      <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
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
