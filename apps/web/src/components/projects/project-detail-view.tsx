'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Calendar, CheckSquare, Activity, Plus } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { SourceBadge } from '@/components/ui/source-badge';
import { getSupabaseClient } from '@/lib/supabase/client';
import { cn, formatDateTime, formatRelativeDate } from '@/lib/utils';
import type { Project, SyncLog, Task, TaskStatus } from '@/lib/types';

const STATUS_OPTIONS: TaskStatus[] = ['todo', 'in_progress', 'review', 'done', 'blocked'];

export function ProjectDetailView({ projectId }: { projectId: string | null }) {
  const { activeOrg } = useAuth();
  const { t, lang } = useI18n();

  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'timeline' | 'tasks' | 'activity'>('timeline');
  const [sourceFilter, setSourceFilter] = useState('all');

  const loadData = useCallback(async () => {
    if (!activeOrg || !projectId) {
      setLoading(false);
      return;
    }
    const supabase = getSupabaseClient();
    const [projRes, taskRes, logRes] = await Promise.all([
      supabase
        .from('projects')
        .select('*')
        .eq('id', projectId)
        .eq('org_id', activeOrg.id)
        .maybeSingle(),
      supabase
        .from('tasks')
        .select('*')
        .eq('project_id', projectId)
        .eq('org_id', activeOrg.id)
        .order('updated_at', { ascending: false }),
      supabase
        .from('sync_logs')
        .select('*')
        .eq('org_id', activeOrg.id)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    setProject((projRes.data as Project | null) ?? null);
    setTasks((taskRes.data ?? []) as Task[]);
    setSyncLogs((logRes.data ?? []) as SyncLog[]);
    setLoading(false);
  }, [activeOrg, projectId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Live Supabase Realtime updates scoped to this project's tasks & org sync_logs
  useEffect(() => {
    if (!activeOrg || !projectId) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`project-detail-${projectId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `project_id=eq.${projectId}` },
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
  }, [activeOrg, loadData, projectId]);

  async function handleStatusChange(taskId: string, nextStatus: TaskStatus) {
    setTasks((prev) =>
      prev.map((item) => (item.id === taskId ? { ...item, status: nextStatus } : item))
    );
    const supabase = getSupabaseClient();
    await supabase.from('tasks').update({ status: nextStatus }).eq('id', taskId);
  }

  const sources = useMemo(
    () => Array.from(new Set(tasks.map((task) => task.source_platform || 'manual'))).sort(),
    [tasks]
  );

  const visibleTasks = useMemo(() => {
    if (sourceFilter === 'all') return tasks;
    return tasks.filter((item) => item.source_platform === sourceFilter);
  }, [sourceFilter, tasks]);

  const scheduledTasks = useMemo(
    () =>
      [...visibleTasks]
        .filter((item) => Boolean(item.due_date))
        .sort(
          (a, b) =>
            new Date(a.due_date as string).getTime() - new Date(b.due_date as string).getTime()
        ),
    [visibleTasks]
  );

  const undatedTasks = useMemo(
    () => visibleTasks.filter((item) => !item.due_date),
    [visibleTasks]
  );

  const activityEntries = useMemo(() => {
    const taskEvents = tasks.slice(0, 25).map((task) => ({
      id: `task-${task.id}`,
      kind: 'task' as const,
      timestamp: task.updated_at,
      title: task.title,
      source: task.source_platform,
      detail: `${t.tasks.status[task.status]} · ${t.tasks.priority[task.priority]}`,
    }));

    const logEvents = syncLogs.map((log) => ({
      id: `log-${log.id}`,
      kind: 'sync' as const,
      timestamp: log.created_at,
      title: `${t.connectors.syncStatus[log.status]} (${log.items_synced} ${t.connectors.itemsSynced})`,
      source: 'sync_logs',
      detail: log.error_message || '',
    }));

    return [...taskEvents, ...logEvents].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [syncLogs, t.connectors.itemsSynced, t.connectors.syncStatus, t.tasks.priority, t.tasks.status, tasks]);

  const completedCount = tasks.filter((item) => item.status === 'done').length;
  const overdueCount = tasks.filter(
    (item) =>
      item.status !== 'done' &&
      item.due_date &&
      new Date(item.due_date).getTime() < Date.now()
  ).length;

  if (loading) {
    return <div className="pm-card p-10 text-center text-sm text-ink-subtle">{t.common.loading}</div>;
  }

  if (!projectId || !project) {
    return (
      <div className="space-y-4">
        <Link href="/dashboard/projects" className="pm-btn-ghost h-8 px-2 text-xs">
          <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" />
          <span>{t.projectDetail.backToProjects}</span>
        </Link>
        <div className="pm-card p-10 text-center text-sm text-ink-muted">
          {t.projectDetail.notFound}
        </div>
      </div>
    );
  }

  const tabs = [
    { id: 'timeline' as const, label: t.projectDetail.timelineTab, icon: Calendar },
    { id: 'tasks' as const, label: t.projectDetail.tasksTab, icon: CheckSquare },
    { id: 'activity' as const, label: t.projectDetail.activityTab, icon: Activity },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link href="/dashboard/projects" className="pm-btn-ghost h-8 w-fit px-2 text-xs">
          <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" />
          <span>{t.projectDetail.backToProjects}</span>
        </Link>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{project.name}</h1>
            {project.description && (
              <p className="max-w-2xl text-sm text-ink-muted">{project.description}</p>
            )}
          </div>
          <Link href="/dashboard/tasks" className="pm-btn-primary h-8 px-3 text-xs">
            <Plus className="h-3.5 w-3.5" />
            <span>{t.tasks.newTask}</span>
          </Link>
        </div>

        {/* Summary strip */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="pm-card p-3.5">
            <p className="text-[11px] font-medium text-ink-subtle">{t.projectDetail.totalTasks}</p>
            <p className="mt-1 text-xl font-semibold text-ink">{tasks.length}</p>
          </div>
          <div className="pm-card p-3.5">
            <p className="text-[11px] font-medium text-ink-subtle">{t.projectDetail.completedTasks}</p>
            <p className="mt-1 text-xl font-semibold text-ink">{completedCount}</p>
          </div>
          <div className="pm-card p-3.5">
            <p className="text-[11px] font-medium text-ink-subtle">{t.projectDetail.overdueTasks}</p>
            <p className="mt-1 text-xl font-semibold text-ink">{overdueCount}</p>
          </div>
          <div className="pm-card p-3.5">
            <p className="text-[11px] font-medium text-ink-subtle">{t.projectDetail.sourcesInProject}</p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {sources.length === 0 ? (
                <span className="text-xs text-ink-subtle">—</span>
              ) : (
                sources.map((src) => <SourceBadge key={src} source={src} className="text-[10px]" />)
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Tabs + Source filter */}
      <div className="pm-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex items-center gap-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                    activeTab === tab.id
                      ? 'bg-accent text-accent-fg'
                      : 'text-ink-muted hover:bg-surface-subtle hover:text-ink'
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab !== 'activity' && sources.length > 1 && (
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="pm-input h-8 w-auto py-1 text-xs"
            >
              <option value="all">{t.dashboard.allSources}</option>
              {sources.map((src) => (
                <option key={src} value={src}>
                  {src}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Tab content */}
        {activeTab === 'timeline' && (
          <div className="p-5 space-y-6">
            <div className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                {t.projectDetail.dueSoon}
              </h2>
              {scheduledTasks.length === 0 ? (
                <p className="text-sm text-ink-subtle">—</p>
              ) : (
                <ol className="relative space-y-3 border-s border-line ps-5">
                  {scheduledTasks.map((task) => {
                    const isOverdue =
                      task.status !== 'done' &&
                      task.due_date &&
                      new Date(task.due_date).getTime() < Date.now();
                    return (
                      <li key={task.id} className="relative">
                        <span
                          className={cn(
                            'absolute -start-[25px] top-2 h-2.5 w-2.5 rounded-full border border-surface',
                            task.status === 'done'
                              ? 'bg-ink'
                              : isOverdue
                              ? 'bg-ink-muted'
                              : 'bg-line-strong'
                          )}
                          aria-hidden="true"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-subtle p-3">
                          <div className="min-w-0 space-y-1">
                            <p
                              className={cn(
                                'text-sm font-medium',
                                task.status === 'done' ? 'line-through text-ink-subtle' : 'text-ink'
                              )}
                            >
                              {task.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                              <SourceBadge source={task.source_platform} className="text-[10px]" />
                              <span>{t.tasks.status[task.status]}</span>
                              {task.assignee_name && <span>· {task.assignee_name}</span>}
                            </div>
                          </div>
                          <span className={cn('text-xs', isOverdue ? 'font-semibold text-ink' : 'text-ink-subtle')}>
                            {formatRelativeDate(task.due_date, lang)}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {undatedTasks.length > 0 && (
              <div className="space-y-3 border-t border-line pt-5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-subtle">
                  {t.projectDetail.undatedTasks}
                </h2>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {undatedTasks.map((task) => (
                    <li
                      key={task.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs"
                    >
                      <span className="truncate font-medium text-ink">{task.title}</span>
                      <SourceBadge source={task.source_platform} className="text-[10px]" />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {activeTab === 'tasks' && (
          <div className="overflow-x-auto">
            {visibleTasks.length === 0 ? (
              <div className="p-10 text-center text-sm text-ink-subtle">{t.dashboard.noTasksYet}</div>
            ) : (
              <table className="w-full text-start text-sm">
                <thead>
                  <tr className="border-b border-line bg-surface-subtle text-xs font-medium text-ink-subtle">
                    <th className="px-4 py-3 text-start">{t.tasks.titleLabel}</th>
                    <th className="px-4 py-3 text-start">{t.tasks.sourceLabel}</th>
                    <th className="px-4 py-3 text-start">{t.tasks.statusLabel}</th>
                    <th className="px-4 py-3 text-start">{t.tasks.priorityLabel}</th>
                    <th className="px-4 py-3 text-start">{t.tasks.assigneeLabel}</th>
                    <th className="px-4 py-3 text-start">{t.tasks.dueDateLabel}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {visibleTasks.map((task) => (
                    <tr key={task.id} className="hover:bg-surface-subtle/60">
                      <td className="px-4 py-3 font-medium text-ink">{task.title}</td>
                      <td className="px-4 py-3">
                        <SourceBadge source={task.source_platform} />
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={task.status}
                          onChange={(e) => handleStatusChange(task.id, e.target.value as TaskStatus)}
                          className="pm-input h-7 w-auto py-0.5 text-xs"
                        >
                          {STATUS_OPTIONS.map((st) => (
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
                      <td className="px-4 py-3 text-xs text-ink-subtle">
                        {formatRelativeDate(task.due_date, lang)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'activity' && (
          <div className="p-5">
            {activityEntries.length === 0 ? (
              <p className="py-8 text-center text-sm text-ink-subtle">{t.projectDetail.noActivity}</p>
            ) : (
              <ul className="divide-y divide-line">
                {activityEntries.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <SourceBadge source={entry.source} className="text-[10px]" />
                        <span className="text-xs font-medium text-ink">{entry.title}</span>
                      </div>
                      {entry.detail && (
                        <p className="text-[11px] text-ink-muted">{entry.detail}</p>
                      )}
                    </div>
                    <span className="shrink-0 text-[11px] text-ink-subtle">
                      {formatDateTime(entry.timestamp, lang)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
