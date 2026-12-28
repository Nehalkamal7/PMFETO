'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2, Plug, RefreshCw } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { getSupabaseClient } from '@/lib/supabase/client';
import { formatDateTime } from '@/lib/utils';
import type { Connector, SyncLog } from '@/lib/types';

const PROVIDERS = ['github', 'jira', 'trello', 'linear', 'csv'];

export default function ConnectorsPage() {
  const { activeOrg, user } = useAuth();
  const { t, lang } = useI18n();

  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [provider, setProvider] = useState('github');
  const [intervalSec, setIntervalSec] = useState(900);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const [connRes, logRes] = await Promise.all([
      supabase
        .from('connectors')
        .select('id, org_id, user_id, provider, status, sync_interval_sec, last_synced_at, last_error, created_at, updated_at')
        .eq('org_id', activeOrg.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('sync_logs')
        .select('*')
        .eq('org_id', activeOrg.id)
        .order('created_at', { ascending: false })
        .limit(25),
    ]);
    setConnectors((connRes.data ?? []) as Connector[]);
    setLogs((logRes.data ?? []) as SyncLog[]);
  }, [activeOrg]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Real-time Postgres Changes subscription on sync_logs (NO Ably)
  useEffect(() => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`sync-logs-${activeOrg.id}`)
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

  async function handleAddConnector(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!activeOrg || !user) return;
    setError(null);
    setSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      const { error: insertError } = await supabase.from('connectors').insert({
        org_id: activeOrg.id,
        user_id: user.id,
        provider,
        status: 'paused',
        sync_interval_sec: Math.max(60, Number(intervalSec) || 900),
      });
      if (insertError) {
        setError(insertError.message);
        return;
      }
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogSync(connectorId: string) {
    setError(null);
    const supabase = getSupabaseClient();
    const { error: logError } = await supabase.from('sync_logs').insert({
      connector_id: connectorId,
      status: 'success',
      items_synced: 0,
    });
    if (logError) {
      setError(logError.message);
      return;
    }
    await supabase
      .from('connectors')
      .update({ last_synced_at: new Date().toISOString(), status: 'active' })
      .eq('id', connectorId);
    await loadData();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{t.connectors.title}</h1>
        <p className="text-sm text-ink-muted">{t.connectors.subtitle}</p>
      </div>

      <form onSubmit={handleAddConnector} className="pm-card p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-ink">{t.connectors.addConnector}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            className="pm-input"
          >
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={60}
            max={86400}
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            className="pm-input"
            dir="ltr"
          />
          <button type="submit" disabled={submitting} className="pm-btn-primary">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}
            <span>{t.connectors.addConnector}</span>
          </button>
        </div>
        {error && (
          <div className="rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink">
            {error}
          </div>
        )}
      </form>

      {/* Connector list */}
      <div className="grid gap-4 sm:grid-cols-2">
        {connectors.length === 0 ? (
          <div className="pm-card p-8 text-center text-sm text-ink-subtle sm:col-span-2">
            {t.connectors.noConnectors}
          </div>
        ) : (
          connectors.map((conn) => (
            <div key={conn.id} className="pm-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface-subtle text-ink">
                    <Plug className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold capitalize text-ink">{conn.provider}</p>
                    <p className="text-[11px] text-ink-subtle">{conn.sync_interval_sec}s</p>
                  </div>
                </div>
                <span className="pm-badge">{t.connectors.status[conn.status]}</span>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-3 text-xs text-ink-muted">
                <span>
                  {t.connectors.lastSynced}: {formatDateTime(conn.last_synced_at, lang)}
                </span>
                <button
                  type="button"
                  onClick={() => handleLogSync(conn.id)}
                  className="pm-btn-secondary h-7 px-2.5 text-xs"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>{t.connectors.runSync}</span>
                </button>
              </div>
              {conn.last_error && (
                <p className="rounded-md border border-line bg-surface-subtle px-2.5 py-1.5 text-[11px] text-ink-muted">
                  {conn.last_error}
                </p>
              )}
            </div>
          ))
        )}
      </div>

      {/* Live sync logs */}
      <div className="pm-card">
        <div className="border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold text-ink">{t.connectors.logsTitle}</h2>
        </div>
        {logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-subtle">{t.connectors.noLogs}</div>
        ) : (
          <ul className="divide-y divide-line">
            {logs.map((log) => (
              <li key={log.id} className="flex items-center justify-between gap-3 px-5 py-3 text-xs">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="pm-badge">{t.connectors.syncStatus[log.status]}</span>
                  <span className="text-ink-muted">
                    {log.items_synced} {t.connectors.itemsSynced}
                  </span>
                  {log.error_message && (
                    <span className="truncate text-ink-subtle">{log.error_message}</span>
                  )}
                </div>
                <span className="shrink-0 text-ink-subtle">
                  {formatDateTime(log.created_at, lang)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
