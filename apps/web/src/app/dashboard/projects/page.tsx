'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, FolderKanban, Loader2, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { SourceBadge } from '@/components/ui/source-badge';
import { getSupabaseClient } from '@/lib/supabase/client';
import { formatRelativeDate } from '@/lib/utils';
import type { Project, Task } from '@/lib/types';

export default function ProjectsPage() {
  const { activeOrg, user } = useAuth();
  const { t, lang } = useI18n();

  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Array<Pick<Task, 'project_id' | 'status' | 'source_platform'>>>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const supabase = getSupabaseClient();
      const [projRes, taskRes] = await Promise.all([
        supabase
          .from('projects')
          .select('*')
          .eq('org_id', activeOrg.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('tasks')
          .select('project_id, status, source_platform')
          .eq('org_id', activeOrg.id),
      ]);
      if (!projRes.error) {
        setProjects((projRes.data ?? []) as Project[]);
      }
      if (!taskRes.error) {
        setTasks((taskRes.data ?? []) as Array<Pick<Task, 'project_id' | 'status' | 'source_platform'>>);
      }
    } finally {
      setLoading(false);
    }
  }, [activeOrg]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeOrg || !user || !name.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      const { error: insertError } = await supabase.from('projects').insert({
        org_id: activeOrg.id,
        name: name.trim(),
        description: description.trim(),
        created_by: user.id,
      });
      if (insertError) {
        setError(insertError.message);
        return;
      }
      setName('');
      setDescription('');
      await loadProjects();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(projectId: string) {
    if (!window.confirm(t.projects.deleteConfirm)) return;
    const supabase = getSupabaseClient();
    const { error: deleteError } = await supabase.from('projects').delete().eq('id', projectId);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    await loadProjects();
  }

  const projectStats = useMemo(() => {
    const map = new Map<string, { total: number; done: number; sources: Set<string> }>();
    tasks.forEach((task) => {
      const cur = map.get(task.project_id) ?? { total: 0, done: 0, sources: new Set<string>() };
      cur.total += 1;
      if (task.status === 'done') cur.done += 1;
      if (task.source_platform) cur.sources.add(task.source_platform);
      map.set(task.project_id, cur);
    });
    return map;
  }, [tasks]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{t.projects.title}</h1>
        <p className="text-sm text-ink-muted">{t.projects.subtitle}</p>
      </div>

      <form onSubmit={handleCreate} className="pm-card p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-ink">{t.projects.newProject}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t.projects.namePlaceholder}
            className="pm-input"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t.projects.descPlaceholder}
            className="pm-input"
          />
        </div>
        {error && (
          <div className="rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink">
            {error}
          </div>
        )}
        <div>
          <button type="submit" disabled={submitting} className="pm-btn-primary">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            <span>{t.common.create}</span>
          </button>
        </div>
      </form>

      {loading ? (
        <div className="pm-card p-8 text-center text-sm text-ink-subtle">{t.common.loading}</div>
      ) : projects.length === 0 ? (
        <div className="pm-card p-10 text-center text-sm text-ink-subtle">{t.projects.empty}</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => {
            const stats = projectStats.get(project.id);
            const total = stats?.total ?? 0;
            const done = stats?.done ?? 0;
            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
            const sources = stats ? Array.from(stats.sources).sort() : [];

            return (
              <div key={project.id} className="pm-card flex flex-col justify-between p-5 transition-colors hover:border-line-strong">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface-subtle text-ink">
                      <FolderKanban className="h-4 w-4" />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(project.id)}
                      aria-label={t.common.delete}
                      className="pm-btn-ghost h-7 w-7 p-0 text-ink-subtle hover:text-ink"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-ink">
                    <Link href={`/projects?id=${project.id}`} className="hover:underline underline-offset-4">
                      {project.name}
                    </Link>
                  </h3>
                  {project.description && (
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      {project.description}
                    </p>
                  )}

                  {/* Live progress bar derived from workspace tasks */}
                  <div className="mt-4 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-ink-muted">
                        {done} / {total} tasks done
                      </span>
                      <span className="font-mono font-semibold text-ink">{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full border border-line bg-surface-subtle">
                      <div
                        className="h-full rounded-full bg-accent transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {sources.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {sources.slice(0, 4).map((src) => (
                        <SourceBadge key={src} source={src} className="text-[10px] px-1.5" />
                      ))}
                    </div>
                  )}
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-[11px] text-ink-subtle">
                  <span className="pm-badge py-0">
                    {project.status === 'active'
                      ? t.projects.statusActive
                      : t.projects.statusArchived}
                  </span>
                  <Link
                    href={`/projects?id=${project.id}`}
                    className="inline-flex items-center gap-1 font-medium text-ink-muted hover:text-ink"
                  >
                    <span>{formatRelativeDate(project.created_at, lang)}</span>
                    <ArrowRight className="h-3 w-3 rtl:rotate-180" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
