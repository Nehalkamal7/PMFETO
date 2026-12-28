'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { getSupabaseClient } from '@/lib/supabase/client';
import { formatRelativeDate } from '@/lib/utils';
import type { Project, Task, TaskPriority, TaskStatus } from '@/lib/types';

const STATUS_OPTIONS: TaskStatus[] = ['todo', 'in_progress', 'review', 'done', 'blocked'];
const PRIORITY_OPTIONS: TaskPriority[] = ['low', 'medium', 'high', 'urgent'];

export default function TasksPage() {
  const { activeOrg, user } = useAuth();
  const { t, lang } = useI18n();

  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [assignee, setAssignee] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [creating, setCreating] = useState(false);

  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all');

  const loadData = useCallback(async () => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const [projRes, taskRes] = await Promise.all([
      supabase
        .from('projects')
        .select('*')
        .eq('org_id', activeOrg.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('tasks')
        .select('*')
        .eq('org_id', activeOrg.id)
        .order('updated_at', { ascending: false }),
    ]);

    const loadedProjects = (projRes.data ?? []) as Project[];
    setProjects(loadedProjects);
    setProjectId((cur) =>
      cur && loadedProjects.some((p) => p.id === cur) ? cur : loadedProjects[0]?.id ?? ''
    );
    setTasks((taskRes.data ?? []) as Task[]);
    setLoading(false);
  }, [activeOrg]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Real-time Postgres Changes subscription for tasks
  useEffect(() => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`tasks-table-${activeOrg.id}`)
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

  const projectNames = useMemo(() => {
    const map = new Map<string, string>();
    projects.forEach((p) => map.set(p.id, p.name));
    return map;
  }, [projects]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && item.priority !== priorityFilter) return false;
      return true;
    });
  }, [priorityFilter, statusFilter, tasks]);

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeOrg || !user || !projectId || !title.trim()) return;
    setCreating(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.from('tasks').insert({
        org_id: activeOrg.id,
        project_id: projectId,
        title: title.trim(),
        status: 'todo',
        priority,
        assignee_name: assignee.trim() || null,
        due_date: dueDate ? new Date(dueDate).toISOString() : null,
        source_platform: 'manual',
        created_by: user.id,
      });
      if (!error) {
        setTitle('');
        setAssignee('');
        setDueDate('');
        await loadData();
      }
    } finally {
      setCreating(false);
    }
  }

  async function handleStatusChange(taskId: string, nextStatus: TaskStatus) {
    const supabase = getSupabaseClient();
    await supabase.from('tasks').update({ status: nextStatus }).eq('id', taskId);
    await loadData();
  }

  async function handleDelete(taskId: string) {
    const supabase = getSupabaseClient();
    await supabase.from('tasks').delete().eq('id', taskId);
    await loadData();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{t.tasks.title}</h1>
        <p className="text-sm text-ink-muted">{t.tasks.subtitle}</p>
      </div>

      {/* Create form */}
      <form onSubmit={handleCreate} className="pm-card p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-ink">{t.tasks.newTask}</h2>
        {projects.length === 0 ? (
          <p className="text-xs text-ink-muted">{t.dashboard.noProjectsYet}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t.tasks.titlePlaceholder}
              className="pm-input lg:col-span-2"
            />
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="pm-input"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              className="pm-input"
            >
              {PRIORITY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {t.tasks.priority[opt]}
                </option>
              ))}
            </select>
            <button type="submit" disabled={creating} className="pm-btn-primary">
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              <span>{t.common.create}</span>
            </button>
            <input
              type="text"
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              placeholder={t.tasks.assigneePlaceholder}
              className="pm-input"
            />
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="pm-input"
              dir="ltr"
            />
          </div>
        )}
      </form>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <span>{t.tasks.filterStatus}:</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TaskStatus | 'all')}
            className="pm-input h-8 w-auto py-1 text-xs"
          >
            <option value="all">{t.common.all}</option>
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {t.tasks.status[opt]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <span>{t.tasks.filterPriority}:</span>
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'all')}
            className="pm-input h-8 w-auto py-1 text-xs"
          >
            <option value="all">{t.common.all}</option>
            {PRIORITY_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {t.tasks.priority[opt]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tasks table */}
      <div className="pm-card overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-sm text-ink-subtle">{t.common.loading}</div>
        ) : filteredTasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-ink-subtle">{t.tasks.empty}</div>
        ) : (
          <table className="w-full text-start text-sm">
            <thead>
              <tr className="border-b border-line bg-surface-subtle text-xs font-medium text-ink-subtle">
                <th className="px-4 py-3 text-start">{t.tasks.titleLabel}</th>
                <th className="px-4 py-3 text-start">{t.tasks.projectLabel}</th>
                <th className="px-4 py-3 text-start">{t.tasks.statusLabel}</th>
                <th className="px-4 py-3 text-start">{t.tasks.priorityLabel}</th>
                <th className="px-4 py-3 text-start">{t.tasks.assigneeLabel}</th>
                <th className="px-4 py-3 text-start">{t.tasks.dueDateLabel}</th>
                <th className="px-4 py-3 text-start">{t.tasks.sourceLabel}</th>
                <th className="px-4 py-3 text-end" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredTasks.map((task) => (
                <tr key={task.id} className="hover:bg-surface-subtle/60">
                  <td className="px-4 py-3 font-medium text-ink">{task.title}</td>
                  <td className="px-4 py-3 text-xs text-ink-muted">
                    {projectNames.get(task.project_id) ?? '—'}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={task.status}
                      onChange={(e) => handleStatusChange(task.id, e.target.value as TaskStatus)}
                      className="pm-input h-7 w-auto py-0.5 text-xs"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {t.tasks.status[opt]}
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
                  <td className="px-4 py-3">
                    <span className="font-mono text-[11px] text-ink-subtle">
                      {task.source_platform}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <button
                      type="button"
                      onClick={() => handleDelete(task.id)}
                      aria-label={t.common.delete}
                      className="pm-btn-ghost h-7 w-7 p-0 text-ink-subtle hover:text-ink"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
