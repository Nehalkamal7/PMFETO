'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  FolderKanban,
  Loader2,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useBriefing } from '@/components/providers/briefing-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { SourceBadge } from '@/components/ui/source-badge';
import { API_BASE_URL, getSupabaseClient } from '@/lib/supabase/client';
import { getTodayDateInTimezone } from '@/lib/notifications';
import { cn, formatDateTime } from '@/lib/utils';
import type { ActiveThread, DailyReport, Task } from '@/lib/types';

type TodayTab = 'updates' | 'threads' | 'report';

const MESSAGE_SOURCES = new Set([
  'slack',
  'discord',
  'slack_discord',
  'whatsapp_bridge',
  'whatsapp',
]);

function buildLocalQuickDraft(
  tasks: Task[],
  reportDate: string,
  lang: 'en' | 'ar'
): string {
  if (tasks.length === 0) {
    return lang === 'ar'
      ? `# الملخص اليومي — ${reportDate}\n\nلا توجد تحديثات متزامنة لهذا اليوم.`
      : `# Daily Briefing — ${reportDate}\n\nNo synced updates found for this day.`;
  }
  const byStatus = new Map<string, Task[]>();
  tasks.forEach((task) => {
    const arr = byStatus.get(task.status) ?? [];
    arr.push(task);
    byStatus.set(task.status, arr);
  });
  const headings: Record<string, string> =
    lang === 'ar'
      ? { done: 'مكتملة', in_progress: 'قيد التنفيذ', review: 'قيد المراجعة', blocked: 'متوقفة', todo: 'قيد الانتظار' }
      : { done: 'Completed', in_progress: 'In Progress', review: 'In Review', blocked: 'Blocked', todo: 'To Do' };

  const lines: string[] = [
    lang === 'ar' ? `# الملخص اليومي — ${reportDate}` : `# Daily Briefing — ${reportDate}`,
    '',
  ];
  for (const key of ['done', 'in_progress', 'review', 'blocked', 'todo']) {
    const group = byStatus.get(key) ?? [];
    if (!group.length) continue;
    lines.push(`## ${headings[key]} (${group.length})`);
    group.forEach((task) => {
      const assignee = task.assignee_name ? ` — ${task.assignee_name}` : '';
      lines.push(`- [${task.source_platform}] ${task.title}${assignee}`);
    });
    lines.push('');
  }
  return lines.join('\n').trim();
}

export default function TodayPage() {
  const { activeOrg, session, user } = useAuth();
  const { briefingEnabled, briefingSettings } = useBriefing();
  const { t, lang } = useI18n();

  const tzName = briefingSettings?.timezone || 'UTC';
  const reportDate = useMemo(() => getTodayDateInTimezone(tzName), [tzName]);
  const slaMinutes = briefingSettings?.reply_sla_minutes ?? 30;

  const [activeTab, setActiveTab] = useState<TodayTab>('updates');
  const [updates, setUpdates] = useState<Task[]>([]);
  const [threads, setThreads] = useState<ActiveThread[]>([]);
  const [report, setReport] = useState<DailyReport | null>(null);
  const [editorText, setEditorText] = useState('');
  const [showOriginal, setShowOriginal] = useState(false);

  const [loading, setLoading] = useState(true);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [creatingDraft, setCreatingDraft] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);
  const [savedEdits, setSavedEdits] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const deriveThreadsClientSide = useCallback(
    (items: Task[]): ActiveThread[] => {
      const now = Date.now();
      const map = new Map<string, Task[]>();
      for (const item of items) {
        const meta = (item.metadata_json ?? {}) as Record<string, unknown>;
        const isThread =
          MESSAGE_SOURCES.has((item.source_platform || '').toLowerCase()) ||
          Boolean(meta.chat_name || meta.channel);
        if (!isThread) continue;
        const name = String(meta.chat_name || meta.channel || item.assignee_name || item.source_platform);
        const key = `${item.source_platform}:${name.toLowerCase()}`;
        const list = map.get(key) ?? [];
        list.push(item);
        map.set(key, list);
      }

      const out: ActiveThread[] = [];
      map.forEach((group, key) => {
        const sorted = [...group].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        const latest = sorted[0];
        const meta = (latest.metadata_json ?? {}) as Record<string, unknown>;
        const awaiting = latest.status !== 'done' && String(meta.direction || 'incoming') !== 'outgoing';
        const elapsedMin = Math.floor((now - new Date(latest.updated_at).getTime()) / 60000);
        const isOverdue = awaiting && elapsedMin > slaMinutes;
        out.push({
          thread_key: key,
          thread_name: String(meta.chat_name || meta.channel || latest.assignee_name || latest.source_platform),
          source_platform: latest.source_platform,
          message_count: group.length,
          latest_title: latest.title,
          latest_sender: (meta.sender as string | undefined) ?? latest.assignee_name,
          latest_at: latest.updated_at,
          awaiting_reply: awaiting,
          is_sla_overdue: isOverdue,
          overdue_minutes: isOverdue ? elapsedMin - slaMinutes : 0,
        });
      });

      return out.sort((a, b) => Number(b.is_sla_overdue) - Number(a.is_sla_overdue) || b.overdue_minutes - a.overdue_minutes);
    },
    [slaMinutes]
  );

  const loadToday = useCallback(async () => {
    if (!activeOrg || !user || !briefingEnabled) {
      setLoading(false);
      return;
    }

    try {
      if (session?.access_token) {
        const res = await fetch(
          `${API_BASE_URL}/api/briefing/today?org_id=${activeOrg.id}&report_date=${reportDate}`,
          { headers: { Authorization: `Bearer ${session.access_token}` } }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            updates: Task[];
            threads: ActiveThread[];
            report: DailyReport | null;
          };
          setUpdates(data.updates ?? []);
          setThreads(data.threads ?? []);
          setReport(data.report);
          setEditorText(data.report?.edited_text || data.report?.original_text || '');
          setLoading(false);
          return;
        }
      }
    } catch {
      // Fallback cleanly to direct Supabase read
    }

    const supabase = getSupabaseClient();
    const startOfDay = new Date(`${reportDate}T00:00:00.000Z`).toISOString();
    const [taskRes, reportRes] = await Promise.all([
      supabase
        .from('tasks')
        .select('*')
        .eq('org_id', activeOrg.id)
        .gte('updated_at', startOfDay)
        .order('updated_at', { ascending: false })
        .limit(150),
      supabase
        .from('daily_reports')
        .select('*')
        .eq('org_id', activeOrg.id)
        .eq('user_id', user.id)
        .eq('report_date', reportDate)
        .maybeSingle(),
    ]);

    const loadedTasks = (taskRes.data ?? []) as Task[];
    const loadedReport = (reportRes.data as DailyReport | null) ?? null;
    setUpdates(loadedTasks);
    setThreads(deriveThreadsClientSide(loadedTasks));
    setReport(loadedReport);
    setEditorText(loadedReport?.edited_text || loadedReport?.original_text || '');
    setLoading(false);
  }, [activeOrg, briefingEnabled, deriveThreadsClientSide, reportDate, session?.access_token, user]);

  useEffect(() => {
    loadToday();
  }, [loadToday]);

  async function handleGenerateAi() {
    if (!activeOrg || !session?.access_token) {
      setFeedback(t.briefing.apiNeededForAi);
      return;
    }
    setGeneratingAi(true);
    setFeedback(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/briefing/generate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ org_id: activeOrg.id, report_date: reportDate, lang }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.detail || t.briefing.apiNeededForAi);
        return;
      }
      const saved = data as DailyReport;
      setReport(saved);
      setEditorText(saved.edited_text || saved.original_text);
    } catch {
      setFeedback(t.briefing.apiNeededForAi);
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleQuickDraft() {
    if (!activeOrg || !user) return;
    setCreatingDraft(true);
    setFeedback(null);
    try {
      if (session?.access_token) {
        const res = await fetch(`${API_BASE_URL}/api/briefing/quick-draft`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ org_id: activeOrg.id, report_date: reportDate, lang }),
        });
        if (res.ok) {
          const saved = (await res.json()) as DailyReport;
          setReport(saved);
          setEditorText(saved.edited_text || saved.original_text);
          return;
        }
      }
    } catch {
      // Fall through to local draft saved directly in Supabase
    } finally {
      setCreatingDraft(false);
    }

    const localText = buildLocalQuickDraft(updates, reportDate, lang);
    const coverage = `${updates.length} item(s) on ${reportDate} (${tzName})`;
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from('daily_reports')
      .upsert(
        {
          org_id: activeOrg.id,
          user_id: user.id,
          report_date: reportDate,
          source_type: 'local_draft',
          original_text: localText,
          edited_text: report?.edited_text || localText,
          coverage_note: coverage,
          generated_at: new Date().toISOString(),
        },
        { onConflict: 'org_id,user_id,report_date' }
      )
      .select('*')
      .maybeSingle();

    if (data) {
      const saved = data as DailyReport;
      setReport(saved);
      setEditorText(saved.edited_text || saved.original_text);
    } else {
      setEditorText(localText);
    }
  }

  async function handleSaveEdits() {
    if (!activeOrg || !user) return;
    setSavingEdits(true);
    setSavedEdits(false);
    setFeedback(null);
    try {
      if (session?.access_token) {
        const res = await fetch(`${API_BASE_URL}/api/briefing/${reportDate}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ org_id: activeOrg.id, edited_text: editorText }),
        });
        if (res.ok) {
          setReport((await res.json()) as DailyReport);
          setSavedEdits(true);
          window.setTimeout(() => setSavedEdits(false), 1800);
          return;
        }
      }
    } catch {
      // Fallback to direct Supabase PATCH of edited_text only
    } finally {
      setSavingEdits(false);
    }

    const supabase = getSupabaseClient();
    if (report?.id) {
      const { data } = await supabase
        .from('daily_reports')
        .update({ edited_text: editorText })
        .eq('id', report.id)
        .select('*')
        .maybeSingle();
      if (data) setReport(data as DailyReport);
    } else {
      const { data } = await supabase
        .from('daily_reports')
        .insert({
          org_id: activeOrg.id,
          user_id: user.id,
          report_date: reportDate,
          source_type: 'manual',
          original_text: '',
          edited_text: editorText,
          coverage_note: 'Manual entry',
          generated_at: new Date().toISOString(),
        })
        .select('*')
        .maybeSingle();
      if (data) setReport(data as DailyReport);
    }
    setSavedEdits(true);
    window.setTimeout(() => setSavedEdits(false), 1800);
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(editorText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  }

  // Strictly optional: gentle state if user navigates directly to /today while disabled
  if (!briefingEnabled) {
    return (
      <div className="mx-auto max-w-md py-16">
        <div className="pm-card p-8 text-center space-y-4">
          <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface-subtle text-ink-muted">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-ink">{t.briefing.disabledTitle}</h1>
            <p className="text-sm text-ink-muted">{t.briefing.disabledBody}</p>
          </div>
          <Link href="/settings" className="pm-btn-primary w-full">
            {t.briefing.goToSettings}
          </Link>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: TodayTab; label: string; icon: typeof FolderKanban; count?: number }> = [
    { id: 'updates', label: t.briefing.tabUpdates, icon: FolderKanban, count: updates.length },
    { id: 'threads', label: t.briefing.tabThreads, icon: MessageSquare, count: threads.length },
    { id: 'report', label: t.briefing.tabReport, icon: FileText },
  ];

  const sourceLabel =
    report?.source_type === 'ai'
      ? t.briefing.sourceAi
      : report?.source_type === 'local_draft'
      ? t.briefing.sourceLocal
      : t.briefing.sourceManual;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{t.briefing.todayTitle}</h1>
          <p className="text-sm text-ink-muted">
            {t.briefing.todaySubtitle} <span className="font-mono text-ink">{reportDate}</span>
          </p>
        </div>
        <span className="pm-badge font-mono text-[10px]">{tzName}</span>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-line pb-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                activeTab === tab.id
                  ? 'bg-accent text-accent-fg'
                  : 'border border-line bg-surface text-ink-muted hover:text-ink'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span className="font-mono text-[10px] opacity-75">{tab.count}</span>
              )}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="pm-card p-10 text-center text-sm text-ink-subtle">{t.common.loading}</div>
      ) : activeTab === 'updates' ? (
        /* Tab 1: Project Updates */
        <div className="pm-card">
          {updates.length === 0 ? (
            <div className="p-10 text-center text-sm text-ink-subtle">{t.briefing.noUpdates}</div>
          ) : (
            <ul className="divide-y divide-line">
              {updates.map((item) => (
                <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SourceBadge source={item.source_platform} className="text-[10px]" />
                      <span className="text-sm font-medium text-ink">{item.title}</span>
                    </div>
                    {item.description && (
                      <p className="text-xs text-ink-muted line-clamp-2">{item.description}</p>
                    )}
                    <p className="text-[11px] text-ink-subtle">
                      {t.tasks.status[item.status]} · {t.tasks.priority[item.priority]}
                      {item.assignee_name ? ` · ${item.assignee_name}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-subtle">
                    {formatDateTime(item.updated_at, lang)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : activeTab === 'threads' ? (
        /* Tab 2: Active Threads */
        <div className="pm-card">
          {threads.length === 0 ? (
            <div className="p-10 text-center text-sm text-ink-subtle">{t.briefing.noThreads}</div>
          ) : (
            <ul className="divide-y divide-line">
              {threads.map((thread) => (
                <li
                  key={thread.thread_key}
                  className="flex flex-wrap items-start justify-between gap-3 px-5 py-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SourceBadge source={thread.source_platform} className="text-[10px]" />
                      <span className="text-sm font-semibold text-ink">{thread.thread_name}</span>
                      <span className="font-mono text-[10px] text-ink-subtle">
                        ×{thread.message_count}
                      </span>
                      {thread.is_sla_overdue && (
                        <span className="pm-badge border-line-strong text-[10px] font-semibold text-ink">
                          {t.briefing.slaOverdue} (+{thread.overdue_minutes}
                          {t.briefing.minutesSuffix})
                        </span>
                      )}
                      {!thread.is_sla_overdue && thread.awaiting_reply && (
                        <span className="pm-badge text-[10px]">{t.briefing.awaitingReply}</span>
                      )}
                    </div>
                    <p className="text-xs text-ink-muted">{thread.latest_title}</p>
                  </div>
                  <span className="shrink-0 text-[11px] text-ink-subtle">
                    {formatDateTime(thread.latest_at, lang)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        /* Tab 3: Daily Report Studio */
        <div className="space-y-4">
          <div className="pm-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {report && <span className="pm-badge text-[10px]">{sourceLabel}</span>}
                {report?.coverage_note && (
                  <span className="font-mono text-[10px] text-ink-subtle">
                    {report.coverage_note}
                  </span>
                )}
              </div>
              {report?.generated_at && (
                <span className="text-[11px] text-ink-subtle">
                  {formatDateTime(report.generated_at, lang)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={generatingAi}
                onClick={handleGenerateAi}
                className="pm-btn-primary h-8 px-3 text-xs"
              >
                {generatingAi ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>{generatingAi ? t.briefing.generating : t.briefing.generateAi}</span>
              </button>
              <button
                type="button"
                disabled={creatingDraft}
                onClick={handleQuickDraft}
                className="pm-btn-secondary h-8 px-3 text-xs"
              >
                {creatingDraft && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{creatingDraft ? t.briefing.drafting : t.briefing.quickDraft}</span>
              </button>
            </div>

            {feedback && (
              <div className="rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink">
                {feedback}
              </div>
            )}

            <textarea
              rows={12}
              value={editorText}
              onChange={(e) => setEditorText(e.target.value)}
              placeholder={t.briefing.editorPlaceholder}
              className="pm-input font-mono text-xs leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!editorText}
                className="pm-btn-secondary h-8 px-3 text-xs"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? t.briefing.copiedReport : t.briefing.copyReport}</span>
              </button>
              <button
                type="button"
                disabled={savingEdits}
                onClick={handleSaveEdits}
                className="pm-btn-primary h-8 px-4 text-xs"
              >
                {savingEdits ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : savedEdits ? (
                  <Check className="h-3.5 w-3.5" />
                ) : null}
                <span>
                  {savingEdits
                    ? t.common.saving
                    : savedEdits
                    ? t.common.saved
                    : t.briefing.saveEdits}
                </span>
              </button>
            </div>
          </div>

          {/* Collapsible comparison vs Original AI Draft */}
          <div className="pm-card overflow-hidden">
            <button
              type="button"
              onClick={() => setShowOriginal((prev) => !prev)}
              className="flex w-full items-center justify-between px-5 py-3 text-xs font-medium text-ink-muted hover:bg-surface-subtle hover:text-ink"
            >
              <span>{t.briefing.compareOriginal}</span>
              {showOriginal ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>
            {showOriginal && (
              <div className="border-t border-line bg-surface-subtle p-5">
                {report?.original_text ? (
                  <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-ink-muted">
                    {report.original_text}
                  </pre>
                ) : (
                  <p className="text-xs text-ink-subtle">{t.briefing.noOriginal}</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
