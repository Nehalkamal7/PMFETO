'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Check, Circle, Plus } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { getSupabaseClient } from '@/lib/supabase/client';
import { cn, formatRelativeDate } from '@/lib/utils';
import type { Connector, Project, Task } from '@/lib/types';

export default function DashboardOverviewPage() {
  const { activeOrg, profile, user } = useAuth();
  const { t, lang } = useI18n();

  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [quickTitle, setQuickTitle] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [creating, setCreating] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const [projRes, taskRes, connRes] = await Promise.all([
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
        .limit(12),
      supabase.from('connectors').select('*').eq('org_id', activeOrg.id),
    ]);

    const loadedProjects = (projRes.data ?? []) as Project[];
    setProjects(loadedProjects);
    setSelectedProjectId((current) =>
      current && loadedProjects.some((p) => p.id === current)
        ? current
        : loadedProjects[0]?.id ?? ''
    );
    setTasks((taskRes.data ?? []) as Task[]);
    setConnectors((connRes.data ?? []) as Connector[]);
  }, [activeOrg]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Live Supabase Realtime updates on tasks (NO Ably)
  useEffect(() => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`overview-tasks-${activeOrg.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tasks', filter: `org_id=eq.${activeOrg.id}` },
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
    if (!activeOrg || !user || !selectedProjectId || !quickTitle.trim()) return;
    setCreating(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.from('tasks').insert({
        org_id: activeOrg.id,
        project_id: selectedProjectId,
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

  async function toggleDone(task: Task) {
    const supabase = getSupabaseClient();
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    await supabase.from('tasks').update({ status: nextStatus }).eq('id', task.id);
    await loadData();
  }

  const activeProjectsCount = projects.filter((p) => p.status === 'active').length;
  const openTasksCount = tasks.filter((item) => item.status !== 'done').length;
  const doneTasksCount = tasks.filter((item) => item.status === 'done').length;

  const stats = [
    { label: t.dashboard.stats.projects, value: activeProjectsCount },
    { label: t.dashboard.stats.openTasks, value: openTasksCount },
    { label: t.dashboard.stats.completed, value: doneTasksCount },
    { label: t.dashboard.stats.connectors, value: connectors.length },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          {t.dashboard.welcome}
          {profile?.full_name ? `, ${profile.full_name}` : ''}
        </h1>
        <p className="text-sm text-ink-muted">
          {t.dashboard.overviewSubtitle} <span className="font-medium text-ink">{activeOrg?.name}</span>
        </p>
      </div>

      {/* KPI cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="pm-card p-4">
            <p className="text-xs font-medium text-ink-subtle">{stat.label}</p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-ink">{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Quick add task */}
      <div className="pm-card p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-ink">{t.dashboard.quickAddTask}</h2>
        {projects.length === 0 ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-line-strong bg-surface-subtle p-4 text-sm text-ink-muted">
            <span>{t.dashboard.noProjectsYet}</span>
            <Link href="/dashboard/projects" className="pm-btn-primary h-8 px-3 text-xs">
              <Plus className="h-3.5 w-3.5" />
              <span>{t.projects.newProject}</span>
            </Link>
          </div>
        ) : (
          <form onSubmit={handleQuickAdd} className="mt-3 flex flex-col gap-2.5 sm:flex-row">
            <input
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder={t.tasks.titlePlaceholder}
              className="pm-input flex-1"
              required
            />
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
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

      {/* Recent tasks */}
      <div className="pm-card">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold text-ink">{t.dashboard.recentTasks}</h2>
          <Link href="/dashboard/tasks" className="text-xs font-medium text-ink-muted hover:text-ink">
            {t.dashboard.viewAll}
          </Link>
        </div>

        {tasks.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-ink-subtle">
            {t.dashboard.noTasksYet}
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {tasks.map((task) => {
              const isDone = task.status === 'done';
              return (
                <li
                  key={task.id}
                  className="flex items-center justify-between gap-3 px-5 py-3 transition-colors hover:bg-surface-subtle"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => toggleDone(task)}
                      aria-label={task.title}
                      className="shrink-0 text-ink-muted hover:text-ink"
                    >
                      {isDone ? (
                        <Check className="h-4 w-4 text-ink" />
                      ) : (
                        <Circle className="h-4 w-4" />
                      )}
                    </button>
                    <span
                      className={cn(
                        'truncate text-sm',
                        isDone ? 'line-through text-ink-subtle' : 'text-ink'
                      )}
                    >
                      {task.title}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="pm-badge hidden sm:inline-flex">
                      {t.tasks.priority[task.priority]}
                    </span>
                    <span className="text-xs text-ink-subtle">
                      {formatRelativeDate(task.due_date, lang)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
