'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckSquare,
  FolderKanban,
  LayoutDashboard,
  Plug,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useBriefing } from '@/components/providers/briefing-provider';
import { getSupabaseClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { Project, Task } from '@/lib/types';

interface PaletteItem {
  id: string;
  group: 'Navigation' | 'Projects' | 'Tasks';
  label: string;
  meta?: string;
  href: string;
  icon: typeof LayoutDashboard;
}

export function CommandPalette() {
  const router = useRouter();
  const { activeOrg, profile } = useAuth();
  const { briefingEnabled } = useBriefing();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    function onOpenEvent() {
      setOpen(true);
    }
    window.addEventListener('pmfetoai:open-command-palette', onOpenEvent);
    return () => window.removeEventListener('pmfetoai:open-command-palette', onOpenEvent);
  }, []);

  useEffect(() => {
    if (!open || !activeOrg) return;
    let cancelled = false;
    const supabase = getSupabaseClient();
    Promise.all([
      supabase
        .from('projects')
        .select('id, name, status')
        .eq('org_id', activeOrg.id)
        .order('updated_at', { ascending: false })
        .limit(40),
      supabase
        .from('tasks')
        .select('id, title, status, source_platform, external_id, project_id')
        .eq('org_id', activeOrg.id)
        .order('updated_at', { ascending: false })
        .limit(80),
    ]).then(([projRes, taskRes]) => {
      if (cancelled) return;
      setProjects((projRes.data ?? []) as Project[]);
      setTasks((taskRes.data ?? []) as Task[]);
    });
    return () => {
      cancelled = true;
    };
  }, [activeOrg, open]);

  const items = useMemo<PaletteItem[]>(() => {
    const nav: PaletteItem[] = [
      { id: 'nav-overview', group: 'Navigation', label: 'Command Center', href: '/dashboard', icon: LayoutDashboard },
      ...(briefingEnabled
        ? [{ id: 'nav-today', group: 'Navigation' as const, label: 'Today · AI Daily Briefing', href: '/today', icon: Sparkles }]
        : []),
      { id: 'nav-projects', group: 'Navigation', label: 'Projects', href: '/dashboard/projects', icon: FolderKanban },
      { id: 'nav-tasks', group: 'Navigation', label: 'Tasks', href: '/dashboard/tasks', icon: CheckSquare },
      { id: 'nav-integrations', group: 'Navigation', label: 'Integrations & Connector Hub', href: '/integrations', icon: Plug },
      ...(profile?.role === 'super_admin'
        ? [{ id: 'nav-admin', group: 'Navigation' as const, label: 'Super Admin Console', href: '/admin', icon: ShieldCheck }]
        : []),
      { id: 'nav-settings', group: 'Navigation', label: 'Settings', href: '/settings', icon: Settings },
    ];

    const projectItems: PaletteItem[] = projects.map((p) => ({
      id: `proj-${p.id}`,
      group: 'Projects',
      label: p.name,
      meta: p.status,
      href: `/projects?id=${p.id}`,
      icon: FolderKanban,
    }));

    const taskItems: PaletteItem[] = tasks.map((task) => ({
      id: `task-${task.id}`,
      group: 'Tasks',
      label: task.title,
      meta: task.external_id ? `${task.source_platform} · ${task.external_id}` : task.source_platform,
      href: `/projects?id=${task.project_id}`,
      icon: CheckSquare,
    }));

    const all = [...nav, ...projectItems, ...taskItems];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 14);
    return all
      .filter((item) => `${item.label} ${item.meta ?? ''} ${item.group}`.toLowerCase().includes(q))
      .slice(0, 16);
  }, [briefingEnabled, profile?.role, projects, query, tasks]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  function selectItem(item: PaletteItem) {
    setOpen(false);
    setQuery('');
    router.push(item.href);
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[14vh]"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick search"
        className="pm-card w-full max-w-xl overflow-hidden shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-ink-subtle" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
              } else if (e.key === 'Enter' && items[activeIndex]) {
                e.preventDefault();
                selectItem(items[activeIndex]);
              }
            }}
            placeholder="Search projects, tasks, or jump to a screen…"
            className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-subtle outline-none"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close search"
            className="pm-btn-ghost h-7 w-7 p-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="py-8 text-center text-xs text-ink-subtle">No matching items found.</p>
          ) : (
            <ul className="space-y-0.5">
              {items.map((item, idx) => {
                const Icon = item.icon;
                const isActive = idx === activeIndex;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectItem(item)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-start text-xs transition-colors',
                        isActive ? 'bg-accent text-accent-fg' : 'text-ink hover:bg-surface-subtle'
                      )}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      <span className="truncate flex-1 font-medium">{item.label}</span>
                      <span
                        className={cn(
                          'shrink-0 font-mono text-[10px]',
                          isActive ? 'opacity-80' : 'text-ink-subtle'
                        )}
                      >
                        {item.meta ? `${item.group} · ${item.meta}` : item.group}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-surface-subtle px-4 py-2 text-[10px] font-mono text-ink-subtle">
          <span>↑↓ Navigate · Enter Open</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
