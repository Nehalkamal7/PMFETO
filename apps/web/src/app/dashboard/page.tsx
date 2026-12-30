'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, Columns3, Download, List, Plus, Search, Sparkles, X } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useBriefing } from '@/components/providers/briefing-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { SourceBadge } from '@/components/ui/source-badge';
import { getSupabaseClient } from '@/lib/supabase/client';
import { cn, formatDateTime, formatRelativeDate } from '@/lib/utils';
import { getSourceLabel } from '@/lib/connector-catalog';
import type { Connector, DailyReport, Project, SyncLog, Task, TaskStatus } from '@/lib/types';

const STATUS_COLUMNS: TaskStatus[] = ['todo', 'in_progress', 'review', 'done', 'blocked'];

export default function CommandCenterDashboardPage() {
  const { activeOrg, user } = useAuth();
  const { briefingEnabled, briefingSettings } = useBriefing();
  const { t, lang } = useI18n();

  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [latestSyncLog, setLatestSyncLog] = useState<SyncLog | null>(null);
  const [todayReport, setTodayReport] = useState<DailyReport | null>(null);
  const [loading, setLoading] = useState(true);

  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');

  const [quickTitle, setQuickTitle] = useState('');
  const [quickProjectId, setQuickProjectId] = useState('');
  const [creating, setCreating] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const [projRes, taskRes, connRes, logRes] = await Promise.all([
      supabase
        .from('projects')
        .select('*')
        .eq('org_id', activeOrg.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('tasks')
        .select('*')
        .eq('org_id', activeOrg.id)
        .order('updated_at', { ascending: false })
        .limit(200),
      supabase
        .from('connectors')
        .select('id, org_id, user_id, provider, status, sync_interval_sec, last_synced_at, last_error, created_at, updated_at')
        .eq('org_id', activeOrg.id),
      supabase
        .from('sync_logs')
        .select('*')
        .eq('org_id', activeOrg.id)
        .order('created_at', { ascending: false })
        .limit(1),
    ]);

    if (briefingEnabled && user) {
      const todayKey = new Date().toISOString().slice(0, 10);
      const { data: rep } = await supabase
        .from('daily_reports')
        .select('*')
        .eq('org_id', activeOrg.id)
        .eq('user_id', user.id)
        .eq('report_date', todayKey)
        .maybeSingle();
      setTodayReport((rep as DailyReport | null) ?? null);
    } else {
      setTodayReport(null);
    }

    const loadedProjects = (projRes.data ?? []) as Project[];
    setProjects(loadedProjects);
    setQuickProjectId((cur) =>
      cur && loadedProjects.some((p) => p.id === cur) ? cur : loadedProjects[0]?.id ?? ''
    );
    setTasks((taskRes.data ?? []) as Task[]);
    setConnectors((connRes.data ?? []) as Connector[]);
    setLatestSyncLog(((logRes.data ?? [])[0] as SyncLog | undefined) ?? null);
    setLoading(false);
  }, [activeOrg, briefingEnabled, user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Live Supabase Realtime subscriptions on tasks AND sync_logs (NO Ably)
  useEffect(() => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`command-center-${activeOrg.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `org_id=eq.${activeOrg.id}` },
        () => {
          loadData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sync_logs', filter: `org_id=eq.${activeOrg.id}` },
        () => {
          loadData();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeOrg, loadData]);

  async function handleQuickAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeOrg || !user || !quickProjectId || !quickTitle.trim()) return;
    setCreating(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.from('tasks').insert({
        org_id: activeOrg.id,
        project_id: quickProjectId,
        title: quickTitle.trim(),
        status: 'todo',
        priority: 'medium',
        source_platform: 'manual',
        created_by: user.id,
      });
      if (!error) {
        setQuickTitle('');
        await loadData();
      }
    } finally {
      setCreating(false);
    }
  }

  async function handleStatusChange(taskId: string, nextStatus: TaskStatus) {
    setTasks((prev) =>
      prev.map((item) => (item.id === taskId ? { ...item, status: nextStatus } : item))
    );
    const supabase = getSupabaseClient();
    await supabase.from('tasks').update({ status: nextStatus }).eq('id', taskId);
  }

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    projects.forEach((p) => map.set(p.id, p));
    return map;
  }, [projects]);

  const availableSources = useMemo(() => {
    const set = new Set<string>(tasks.map((task) => task.source_platform || 'manual'));
    connectors.forEach((c) => set.add(c.provider));
    return Array.from(set).sort();
  }, [connectors, tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (sourceFilter !== 'all' && task.source_platform !== sourceFilter) return false;
      if (statusFilter !== 'all' && task.status !== statusFilter) return false;
      if (projectFilter !== 'all' && task.project_id !== projectFilter) return false;
      if (q) {
        const hay = [task.title, task.assignee_name ?? '', task.external_id ?? '', task.description]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projectFilter, searchQuery, sourceFilter, statusFilter, tasks]);

  const activeProjectsCount = projects.filter((p) => p.status === 'active').length;
  const overdueTasksCount = useMemo(() => {
    const now = Date.now();
    return tasks.filter((task) => {
      if (task.status === 'done' || !task.due_date) return false;
      return new Date(task.due_date).getTime() < now;
    }).length;
  }, [tasks]);
  const syncedSourcesCount = useMemo(() => {
    const active = connectors.filter((c) => c.status === 'active').length;
    if (active > 0) return active;
    return new Set(tasks.filter((task) => task.source_platform !== 'manual').map((t) => t.source_platform)).size;
  }, [connectors, tasks]);

  function exportTasksJson() {
    const payload = filteredTasks.map((task) => ({
      id: task.id,
      title: task.title,
      project: projectMap.get(task.project_id)?.name ?? '',
      source: task.source_platform,
      external_id: task.external_id ?? '',
      status: task.status,
      priority: task.priority,
      assignee: task.assignee_name ?? '',
      due_date: task.due_date ?? '',
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pmfetoai-tasks-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportTasksCsv() {
    const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = ['Title', 'Project', 'Source', 'External ID', 'Status', 'Priority', 'Assignee', 'Due Date'];
    const rows = filteredTasks.map((task) =>
      [
        task.title,
        projectMap.get(task.project_id)?.name ?? '',
        task.source_platform,
        task.external_id ?? '',
        task.status,
        task.priority,
        task.assignee_name ?? '',
        task.due_date ?? '',
      ]
        .map(esc)
        .join(',')
    );
    const blob = new Blob([[headers.map(esc).join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pmfetoai-tasks-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const taskSummary = useMemo(() => {
    const done = tasks.filter((item) => item.status === 'done').length;
    const inProgress = tasks.filter((item) => item.status === 'in_progress').length;
    const blocked = tasks.filter((item) => item.status === 'blocked').length;
    return { done, inProgress, blocked };
  }, [tasks]);

  const briefingSnippet = useMemo(() => {
    const raw = (todayReport?.edited_text || todayReport?.original_text || '').trim();
    if (!raw) return '';
    return raw.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').slice(0, 220);
  }, [todayReport]);

  const hasFilters =
    searchQuery.trim() !== '' ||
    sourceFilter !== 'all' ||
    statusFilter !== 'all' ||
    projectFilter !== 'all';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{t.dashboard.welcome}</h1>
          <p className="text-sm text-ink-muted">
            {t.dashboard.overviewSubtitle}{' '}
            <span className="font-medium text-ink">{activeOrg?.name}</span>
          </p>
        </div>
        <Link href="/integrations" className="pm-btn-secondary h-8 px-3 text-xs">
          {t.nav.integrations}
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="pm-card p-4">
          <p className="text-xs font-medium text-ink-subtle">{t.dashboard.stats.projects}</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink">
            {activeProjectsCount}
          </p>
        </div>
        <div className="pm-card p-4">
          <p className="text-xs font-medium text-ink-subtle">{t.dashboard.stats.overdueTasks}</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink">
            {overdueTasksCount}
          </p>
        </div>
        <div className="pm-card p-4">
          <p className="text-xs font-medium text-ink-subtle">{t.dashboard.stats.syncedSources}</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight text-ink">
            {syncedSourcesCount}
          </p>
        </div>
        <div className="pm-card p-4">
          <p className="text-xs font-medium text-ink-subtle">{t.dashboard.stats.lastSyncStatus}</p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-lg font-semibold tracking-tight text-ink capitalize">
              {latestSyncLog
                ? t.connectors.syncStatus[latestSyncLog.status]
                : t.dashboard.noSyncYet}
            </span>
          </div>
          {latestSyncLog && (
            <p className="mt-0.5 text-[11px] text-ink-subtle">
              {formatDateTime(latestSyncLog.created_at, lang)}
            </p>
          )}
        </div>
      </div>

      {/* Live AI Daily Briefing Summary Card */}
      <div className="pm-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-subtle text-ink">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-ink">
                  {lang === 'ar' ? 'الملخص اليومي بالذكاء الاصطناعي' : 'AI Daily Briefing'}
                </h2>
                <span className="pm-badge py-0 text-[10px]">
                  {briefingEnabled
                    ? briefingSettings?.model_name || briefingSettings?.ai_provider || 'Enabled'
                    : lang === 'ar'
                    ? 'اختياري'
                    : 'Opt-in'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-ink-muted">
                {briefingSnippet
                  ? `${briefingSnippet}${briefingSnippet.length >= 220 ? '…' : ''}`
                  : lang === 'ar'
                  ? `ملخص حي: ${taskSummary.done} مكتملة · ${taskSummary.inProgress} قيد التنفيذ · ${taskSummary.blocked} متوقفة`
                  : `Live snapshot: ${taskSummary.done} done · ${taskSummary.inProgress} in progress · ${taskSummary.blocked} blocked`}
              </p>
            </div>
          </div>

          <Link
            href={briefingEnabled ? '/today' : '/settings'}
            className="pm-btn-secondary h-8 shrink-0 px-3 text-xs"
          >
            <span>
              {briefingEnabled
                ? lang === 'ar'
                  ? 'استوديو الملخص'
                  : 'Open Briefing Studio'
                : lang === 'ar'
                ? 'تفعيل الملخص'
                : 'Enable in Settings'}
            </span>
            <ArrowRight className="h-3 w-3 rtl:rotate-180" />
          </Link>
        </div>
      </div>

      {/* Quick add task */}
      <div className="pm-card p-4">
        {projects.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-muted">
            <span>{t.dashboard.noProjectsYet}</span>
            <Link href="/dashboard/projects" className="pm-btn-primary h-8 px-3 text-xs">
              <Plus className="h-3.5 w-3.5" />
              <span>{t.projects.newProject}</span>
            </Link>
          </div>
        ) : (
          <form onSubmit={handleQuickAdd} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder={t.tasks.titlePlaceholder}
              className="pm-input flex-1"
              required
            />
            <select
              value={quickProjectId}
              onChange={(e) => setQuickProjectId(e.target.value)}
              className="pm-input sm:w-48"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button type="submit" disabled={creating} className="pm-btn-primary shrink-0">
              <Plus className="h-4 w-4" />
              <span>{t.common.create}</span>
            </button>
          </form>
        )}
      </div>

      {/* Filter Bar & View Toggle */}
      <div className="pm-card">
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[190px] max-w-xs">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-subtle" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.dashboard.searchPlaceholder}
                className="pm-input h-8 ps-8 text-xs"
              />
            </div>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="pm-input h-8 w-auto py-1 text-xs"
            >
              <option value="all">{t.dashboard.allSources}</option>
              {availableSources.map((src) => (
                <option key={src} value={src}>
                  {getSourceLabel(src)}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="pm-input h-8 w-auto py-1 text-xs"
            >
              <option value="all">{t.dashboard.allStatuses}</option>
              {STATUS_COLUMNS.map((st) => (
                <option key={st} value={st}>
                  {t.tasks.status[st]}
                </option>
              ))}
            </select>

            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="pm-input h-8 w-auto py-1 text-xs"
            >
              <option value="all">{t.dashboard.allProjects}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSourceFilter('all');
                  setStatusFilter('all');
                  setProjectFilter('all');
                }}
                className="pm-btn-ghost h-8 px-2 text-xs"
              >
                <X className="h-3.5 w-3.5" />
                <span>{t.dashboard.clearFilters}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start">
            <button
              type="button"
              onClick={exportTasksCsv}
              disabled={filteredTasks.length === 0}
              className="pm-btn-secondary h-8 px-2.5 text-xs"
              title="Export filtered tasks as CSV"
            >
              <Download className="h-3.5 w-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={exportTasksJson}
              disabled={filteredTasks.length === 0}
              className="pm-btn-secondary h-8 px-2.5 text-xs"
              title="Export filtered tasks as JSON"
            >
              <Download className="h-3.5 w-3.5" />
              <span>JSON</span>
            </button>

            <div
              role="group"
              aria-label="Board view"
              className="inline-flex h-8 shrink-0 items-center rounded-lg border border-line bg-surface p-0.5 text-xs font-medium"
            >
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={cn(
                'inline-flex h-full items-center gap-1.5 rounded-md px-2.5 transition-colors',
                viewMode === 'table' ? 'bg-accent text-accent-fg' : 'text-ink-muted hover:text-ink'
              )}
            >
              <List className="h-3.5 w-3.5" />
              <span>{t.dashboard.viewTable}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={cn(
                'inline-flex h-full items-center gap-1.5 rounded-md px-2.5 transition-colors',
                viewMode === 'kanban' ? 'bg-accent text-accent-fg' : 'text-ink-muted hover:text-ink'
              )}
            >
              <Columns3 className="h-3.5 w-3.5" />
              <span>{t.dashboard.viewKanban}</span>
            </button>
          </div>
          </div>
        </div>

        {/* Unified Task Board */}
        {loading ? (
          <div className="p-10 text-center text-sm text-ink-subtle">{t.common.loading}</div>
        ) : filteredTasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-ink-subtle">{t.dashboard.noTasksYet}</div>
        ) : viewMode === 'table' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead>
                <tr className="border-b border-line bg-surface-subtle text-xs font-medium text-ink-subtle">
                  <th className="px-4 py-3 text-start">{t.tasks.titleLabel}</th>
                  <th className="px-4 py-3 text-start">{t.tasks.sourceLabel}</th>
                  <th className="px-4 py-3 text-start">{t.tasks.projectLabel}</th>
                  <th className="px-4 py-3 text-start">{t.tasks.statusLabel}</th>
                  <th className="px-4 py-3 text-start">{t.tasks.priorityLabel}</th>
                  <th className="px-4 py-3 text-start">{t.tasks.assigneeLabel}</th>
                  <th className="px-4 py-3 text-start">{t.tasks.dueDateLabel}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredTasks.map((task) => {
                  const project = projectMap.get(task.project_id);
                  const isOverdue =
                    task.status !== 'done' &&
                    task.due_date &&
                    new Date(task.due_date).getTime() < Date.now();
                  return (
                    <tr key={task.id} className="hover:bg-surface-subtle/60">
                      <td className="px-4 py-3">
                        <p
                          className={cn(
                            'font-medium',
                            task.status === 'done' ? 'line-through text-ink-subtle' : 'text-ink'
                          )}
                        >
                          {task.title}
                        </p>
                        {task.external_id && (
                          <p className="mt-0.5 font-mono text-[10px] text-ink-subtle">
                            {task.external_id}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <SourceBadge source={task.source_platform} />
                      </td>
                      <td className="px-4 py-3 text-xs text-ink-muted">
                        {project ? (
                          <Link
                            href={`/projects?id=${project.id}`}
                            className="hover:text-ink hover:underline underline-offset-4"
                          >
                            {project.name}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={task.status}
                          onChange={(e) => handleStatusChange(task.id, e.target.value as TaskStatus)}
                          className="pm-input h-7 w-auto py-0.5 text-xs"
                        >
                          {STATUS_COLUMNS.map((st) => (
                            <option key={st} value={st}>
                              {t.tasks.status[st]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <span className="pm-badge">{t.tasks.priority[task.priority]}</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-ink-muted">
                        {task.assignee_name || '—'}
                      </td>
                      <td
                        className={cn(
                          'px-4 py-3 text-xs',
                          isOverdue ? 'font-semibold text-ink underline decoration-dotted' : 'text-ink-subtle'
                        )}
                      >
                        {formatRelativeDate(task.due_date, lang)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* Kanban View */
          <div className="overflow-x-auto p-4">
            <div className="grid min-w-[920px] grid-cols-5 gap-3">
              {STATUS_COLUMNS.map((columnStatus) => {
                const columnTasks = filteredTasks.filter((item) => item.status === columnStatus);
                return (
                  <div
                    key={columnStatus}
                    className="flex flex-col rounded-xl border border-line bg-surface-subtle p-2.5"
                  >
                    <div className="mb-2.5 flex items-center justify-between px-1">
                      <span className="text-xs font-semibold text-ink">
                        {t.tasks.status[columnStatus]}
                      </span>
                      <span className="rounded-full border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                        {columnTasks.length}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {columnTasks.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-line px-2 py-6 text-center text-[11px] text-ink-subtle">
                          —
                        </div>
                      ) : (
                        columnTasks.map((task) => {
                          const project = projectMap.get(task.project_id);
                          return (
                            <div
                              key={task.id}
                              className="rounded-lg border border-line bg-surface p-3 space-y-2 transition-colors hover:border-line-strong"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <SourceBadge source={task.source_platform} className="text-[10px] px-1.5" />
                                <span className="text-[10px] font-medium text-ink-subtle">
                                  {t.tasks.priority[task.priority]}
                                </span>
                              </div>
                              <p className="text-xs font-medium leading-snug text-ink">
                                {task.title}
                              </p>
                              <div className="flex items-center justify-between gap-2 text-[10px] text-ink-subtle">
                                <span className="truncate">{project?.name ?? '—'}</span>
                                <span className="shrink-0">
                                  {formatRelativeDate(task.due_date, lang)}
                                </span>
                              </div>
                              <select
                                value={task.status}
                                onChange={(e) =>
                                  handleStatusChange(task.id, e.target.value as TaskStatus)
                                }
                                aria-label={task.title}
                                className="pm-input h-6 py-0 text-[10px]"
                              >
                                {STATUS_COLUMNS.map((st) => (
                                  <option key={st} value={st}>
                                    {t.tasks.status[st]}
                                  </option>
                                ))}
                              </select>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
