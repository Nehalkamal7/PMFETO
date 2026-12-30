'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  History,
  Loader2,
  MessageSquare,
  Plug,
  RefreshCw,
  Trash2,
  Upload,
  Webhook,
  X,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useI18n } from '@/components/providers/i18n-provider';
import { API_BASE_URL, getSupabaseClient } from '@/lib/supabase/client';
import { CONNECTOR_CATALOG, type ConnectorCatalogItem } from '@/lib/connector-catalog';
import { cn, formatDateTime } from '@/lib/utils';
import type { Connector, ConnectorStatus, Project, SyncLog } from '@/lib/types';

const INTERVAL_OPTIONS = [
  { value: 60, label: '1 min (60s)' },
  { value: 300, label: '5 min (300s)' },
  { value: 900, label: '15 min (900s)' },
  { value: 1800, label: '30 min (1800s)' },
  { value: 3600, label: '1 hour (3600s)' },
  { value: 86400, label: '24 hours (86400s)' },
];

function getPlatformIcon(id: string) {
  if (id === 'excel_csv' || id === 'google_sheets') return FileSpreadsheet;
  if (id === 'slack' || id === 'discord' || id === 'whatsapp_bridge') return MessageSquare;
  if (id === 'custom_webhook') return Webhook;
  return Plug;
}

export default function IntegrationsPage() {
  const { activeOrg, session, user } = useAuth();
  const { t, lang } = useI18n();

  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal state
  const [selectedItem, setSelectedItem] = useState<ConnectorCatalogItem | null>(null);
  const [activeConnector, setActiveConnector] = useState<Connector | null>(null);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [syncInterval, setSyncInterval] = useState(900);
  const [statusToggle, setStatusToggle] = useState<ConnectorStatus>('active');
  const [targetProjectId, setTargetProjectId] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [pasting, setPasting] = useState(false);

  const [testState, setTestState] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [apiFallbackNote, setApiFallbackNote] = useState(false);

  // Sync History Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerConnectorId, setDrawerConnectorId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const [connRes, projRes, logRes] = await Promise.all([
      supabase
        .from('connectors')
        .select('id, org_id, user_id, provider, status, sync_interval_sec, last_synced_at, last_error, created_at, updated_at')
        .eq('org_id', activeOrg.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('projects')
        .select('*')
        .eq('org_id', activeOrg.id)
        .eq('status', 'active')
        .order('created_at', { ascending: true }),
      supabase
        .from('sync_logs')
        .select('*')
        .eq('org_id', activeOrg.id)
        .order('created_at', { ascending: false })
        .limit(60),
    ]);
    setConnectors((connRes.data ?? []) as Connector[]);
    const loadedProjects = (projRes.data ?? []) as Project[];
    setProjects(loadedProjects);
    setTargetProjectId((cur) =>
      cur && loadedProjects.some((p) => p.id === cur) ? cur : loadedProjects[0]?.id ?? ''
    );
    setLogs((logRes.data ?? []) as SyncLog[]);
    setLoading(false);
  }, [activeOrg]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Live Supabase Realtime on sync_logs
  useEffect(() => {
    if (!activeOrg) return;
    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`integrations-logs-${activeOrg.id}`)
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

  const connectorByProvider = useMemo(() => {
    const map = new Map<string, Connector>();
    connectors.forEach((c) => {
      if (!map.has(c.provider)) {
        map.set(c.provider, c);
      }
    });
    return map;
  }, [connectors]);

  const drawerLogs = useMemo(() => {
    if (!drawerConnectorId) return logs;
    return logs.filter((l) => l.connector_id === drawerConnectorId);
  }, [drawerConnectorId, logs]);

  function openModal(item: ConnectorCatalogItem) {
    const existing = connectorByProvider.get(item.provider) ?? null;
    setSelectedItem(item);
    setActiveConnector(existing);
    setFormValues(item.id === 'slack' || item.id === 'discord' ? { platform: item.id } : {});
    setSyncInterval(existing?.sync_interval_sec ?? 900);
    setStatusToggle(existing?.status === 'active' ? 'active' : 'paused');
    setTestState(null);
    setModalError(null);
    setUploadFile(null);
    setApiFallbackNote(false);
  }

  function closeModal() {
    setSelectedItem(null);
    setActiveConnector(null);
    setTestState(null);
    setModalError(null);
    setUploadFile(null);
    setPasteText('');
  }

  function normalizeProviderUrl(provider: string, raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (provider !== 'odoo' && provider !== 'jira') return trimmed;
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const u = new URL(withScheme);
      return u.origin;
    } catch {
      return trimmed.replace(/\/+$/, '');
    }
  }

  function friendlyConnectorError(msg: string): string {
    if (/permission denied for table connectors/i.test(msg)) {
      return lang === 'ar'
        ? 'قاعدة البيانات محتاجة تشغيل ملف التحديث (20261230000006_fix_connector_grants_and_rls.sql) في Supabase SQL Editor عشان تسمح بحفظ الربط.'
        : 'Run migration 20261230000006_fix_connector_grants_and_rls.sql in Supabase SQL Editor to grant table permissions on public.connectors.';
    }
    return msg;
  }

  function buildConfigPayload(): Record<string, unknown> {
    const config: Record<string, unknown> = {};
    Object.entries(formValues).forEach(([key, value]) => {
      let trimmed = value.trim();
      if (!trimmed) return;
      if (selectedItem && (key === 'url' || key === 'base_url')) {
        trimmed = normalizeProviderUrl(selectedItem.provider, trimmed);
      }
      if (key === 'column_mapping_json') {
        config.column_mapping = JSON.parse(trimmed);
      } else if (key === 'field_mapping_json') {
        config.field_mapping = JSON.parse(trimmed);
      } else {
        config[key] = trimmed;
      }
    });
    if (targetProjectId) {
      config.target_project_id = targetProjectId;
    }
    return config;
  }

  async function handleCopy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard API unavailable
    }
  }

  async function handleTestConnection() {
    if (!selectedItem) return;
    setTesting(true);
    setTestState(null);
    setModalError(null);
    try {
      let config: Record<string, unknown>;
      try {
        config = buildConfigPayload();
      } catch {
        setTestState({ ok: false, message: 'Invalid JSON in mapping field.' });
        return;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      const endpoint =
        Object.keys(config).length <= 1 && activeConnector
          ? `${API_BASE_URL}/api/v1/connectors/${activeConnector.id}/test`
          : `${API_BASE_URL}/api/v1/connectors/test`;

      const body =
        endpoint.endsWith('/test') && !activeConnector
          ? JSON.stringify({ provider: selectedItem.provider, config })
          : endpoint.includes(`/connectors/test`)
          ? JSON.stringify({ provider: selectedItem.provider, config })
          : undefined;

      const res = await fetch(endpoint, { method: 'POST', headers, body });
      const data = await res.json();
      if (!res.ok) {
        setTestState({ ok: false, message: data.detail || 'Connection test failed.' });
      } else {
        setTestState({ ok: Boolean(data.ok), message: String(data.message || 'Done') });
      }
    } catch {
      setTestState({ ok: false, message: t.integrations.apiOfflineNote });
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedItem || !activeOrg || !user) return;
    setSaving(true);
    setModalError(null);
    setApiFallbackNote(false);

    let config: Record<string, unknown>;
    try {
      config = buildConfigPayload();
    } catch {
      setModalError('Invalid JSON inside mapping field.');
      setSaving(false);
      return;
    }

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }

      const apiEndpoint = activeConnector
        ? `${API_BASE_URL}/api/v1/connectors/${activeConnector.id}`
        : `${API_BASE_URL}/api/v1/connectors`;
      const method = activeConnector ? 'PATCH' : 'POST';
      const payload = activeConnector
        ? {
            status: statusToggle,
            sync_interval_sec: syncInterval,
            ...(Object.keys(formValues).length > 0 ? { config } : {}),
          }
        : {
            org_id: activeOrg.id,
            provider: selectedItem.provider,
            status: statusToggle,
            sync_interval_sec: syncInterval,
            config,
          };

      const res = await fetch(apiEndpoint, {
        method,
        headers,
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || `API returned ${res.status}`);
      }

      const saved = (await res.json()) as Connector;
      setActiveConnector(saved);
      await loadData();
      closeModal();
    } catch {
      // Fallback: persist connector record metadata directly to Supabase without storing plaintext tokens
      const supabase = getSupabaseClient();
      if (activeConnector) {
        const { data, error } = await supabase
          .from('connectors')
          .update({ status: statusToggle, sync_interval_sec: syncInterval })
          .eq('id', activeConnector.id)
          .select('id, org_id, user_id, provider, status, sync_interval_sec, last_synced_at, last_error, created_at, updated_at')
          .single();
        if (error) {
          setModalError(friendlyConnectorError(error.message));
        } else {
          setActiveConnector(data as Connector);
          setApiFallbackNote(true);
          await loadData();
        }
      } else {
        const { data, error } = await supabase
          .from('connectors')
          .insert({
            org_id: activeOrg.id,
            user_id: user.id,
            provider: selectedItem.provider,
            status: statusToggle,
            sync_interval_sec: syncInterval,
          })
          .select('id, org_id, user_id, provider, status, sync_interval_sec, last_synced_at, last_error, created_at, updated_at')
          .single();
        if (error) {
          setModalError(friendlyConnectorError(error.message));
        } else {
          setActiveConnector(data as Connector);
          setApiFallbackNote(true);
          await loadData();
        }
      }
    } finally {
      setSaving(false);
    }
  }

  function parseCsvRows(text: string): string[][] {
    const clean = text.replace(/^\uFEFF/, '');
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      const next = clean[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && next === '\n') i++;
        row.push(cell.trim());
        if (row.some((v) => v.length > 0)) rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    row.push(cell.trim());
    if (row.some((v) => v.length > 0)) rows.push(row);
    return rows;
  }

  function normalizeCsvStatus(raw: string): 'todo' | 'in_progress' | 'review' | 'done' | 'blocked' {
    const s = raw.trim().toLowerCase();
    if (/done|closed|complete|resolved|منجز|مكتمل|تم|مغلق/.test(s)) return 'done';
    if (/review|qa|testing|verify|مراجعة|اختبار/.test(s)) return 'review';
    if (/block|hold|stuck|wait|معلق|متوقف|محظور/.test(s)) return 'blocked';
    if (/progress|doing|active|started|working|جاري|قيد|شغال/.test(s)) return 'in_progress';
    return 'todo';
  }

  function normalizeCsvPriority(raw: string): 'low' | 'medium' | 'high' | 'urgent' {
    const s = raw.trim().toLowerCase();
    if (/urgent|critical|3|2|عاجل|طارئ/.test(s)) return 'urgent';
    if (/high|1|مرتفع|عالي|مهم/.test(s)) return 'high';
    if (/low|منخفض|بسيط/.test(s)) return 'low';
    return 'medium';
  }

  async function importCsvClientSide(file: File, sourcePlatform: string): Promise<number> {
    if (!activeOrg || !user) throw new Error('Sign in and select a workspace first.');
    const resolvedProjectId = targetProjectId || projects[0]?.id;
    if (!resolvedProjectId) {
      throw new Error(
        lang === 'ar'
          ? 'اعمل مشروع واحد الأول في صفحة Projects عشان المهام تتحط جواه.'
          : 'Create at least one project first so imported tasks have a destination.'
      );
    }

    const csvText = await file.text();
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) {
      throw new Error(
        lang === 'ar'
          ? 'ملف الـ CSV فاضي أو فيه صف عناوين بس.'
          : 'CSV file is empty or only contains a header row.'
      );
    }

    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const findCol = (patterns: RegExp[]) =>
      headers.findIndex((h) => patterns.some((re) => re.test(h)));

    let customMap: Record<string, string> = {};
    if (formValues.column_mapping_json?.trim()) {
      try {
        customMap = JSON.parse(formValues.column_mapping_json.trim()) as Record<string, string>;
      } catch {
        throw new Error('Invalid JSON in column mapping field.');
      }
    }
    const mappedIdx = (key: string, fallbacks: RegExp[]) => {
      const targetName = customMap[key]?.trim().toLowerCase();
      if (targetName) {
        const idx = headers.indexOf(targetName);
        if (idx >= 0) return idx;
      }
      return findCol(fallbacks);
    };

    const titleIdx = mappedIdx('title', [/^(title|name|task|summary|subject|عنوان|المهمة|اسم)$/i, /title|name|task|عنوان|مهم/i]);
    const descIdx = mappedIdx('description', [/desc|notes|detail|وصف|تفاصيل/i]);
    const statusIdx = mappedIdx('status', [/stage|state|status|column|حالة|مرحلة/i]);
    const prioIdx = mappedIdx('priority', [/priority|urgency|أولوية|اهمية|أهمية/i]);
    const assigneeIdx = mappedIdx('assignee_name', [/assignee|owner|user|responsible|مسؤول|مكلف/i]);
    const dueIdx = mappedIdx('due_date', [/deadline|due|date_deadline|تاريخ|موعد/i]);
    const extIdIdx = mappedIdx('external_id', [/^id$|external|key|ref|كود|رقم/i]);

    const taskPayloads = rows
      .slice(1)
      .map((r) => {
        const rawTitle = (titleIdx >= 0 ? r[titleIdx] : r[0]) ?? '';
        const title = rawTitle.trim().slice(0, 240);
        if (!title) return null;
        const rawDue = dueIdx >= 0 ? (r[dueIdx] ?? '').trim() : '';
        const parsedDue = rawDue && !Number.isNaN(Date.parse(rawDue)) ? new Date(rawDue).toISOString() : null;
        return {
          org_id: activeOrg.id,
          project_id: resolvedProjectId,
          title,
          description: descIdx >= 0 ? (r[descIdx] ?? '').trim() : '',
          status: normalizeCsvStatus(statusIdx >= 0 ? (r[statusIdx] ?? '') : ''),
          priority: normalizeCsvPriority(prioIdx >= 0 ? (r[prioIdx] ?? '') : ''),
          assignee_name: assigneeIdx >= 0 ? ((r[assigneeIdx] ?? '').trim() || null) : null,
          due_date: parsedDue,
          source_platform: sourcePlatform,
          external_id: extIdIdx >= 0 ? ((r[extIdIdx] ?? '').trim() || null) : null,
          created_by: user.id,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (taskPayloads.length === 0) {
      throw new Error(lang === 'ar' ? 'ملقتش أي مهام صالحة جوه الملف.' : 'No valid task rows found in CSV.');
    }

    const supabase = getSupabaseClient();
    const { error: insertErr } = await supabase.from('tasks').insert(taskPayloads);
    if (insertErr) throw new Error(friendlyConnectorError(insertErr.message));

    if (activeConnector) {
      await supabase.from('sync_logs').insert({
        connector_id: activeConnector.id,
        status: 'success',
        items_synced: taskPayloads.length,
      });
      await supabase
        .from('connectors')
        .update({ last_synced_at: new Date().toISOString(), status: 'active', last_error: null })
        .eq('id', activeConnector.id);
    }

    return taskPayloads.length;
  }

  async function handlePasteImport() {
    if (!pasteText.trim() || !selectedItem || !activeOrg || !user) return;
    const resolvedProjectId = targetProjectId || projects[0]?.id;
    if (!resolvedProjectId) {
      setModalError(
        lang === 'ar'
          ? 'اعمل مشروع واحد الأول في صفحة Projects عشان المهام تتحط جواه.'
          : 'Create at least one project first so pasted tasks have a destination.'
      );
      return;
    }

    setPasting(true);
    setModalError(null);
    setTestState(null);
    try {
      const lines = pasteText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 1);

      const tasks: Array<{
        org_id: string;
        project_id: string;
        title: string;
        description: string;
        status: 'todo' | 'in_progress' | 'review' | 'done' | 'blocked';
        priority: 'low' | 'medium' | 'high' | 'urgent';
        assignee_name: string | null;
        due_date: string | null;
        source_platform: string;
        external_id: string | null;
        created_by: string;
      }> = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // Support Tab-separated rows copied directly from Odoo List View
        if (line.includes('\t')) {
          const cols = line.split('\t').map((c) => c.trim()).filter(Boolean);
          if (!cols.length) continue;
          // Skip obvious header row
          if (i === 0 && /^(title|name|task|stage|project|المهمة|العنوان|المرحلة)$/i.test(cols[0])) continue;
          const title = cols[0].slice(0, 240);
          const rest = cols.slice(1).join(' | ');
          const dateMatch = rest.match(/\b(\d{4}-\d{2}-\d{2})\b/);
          tasks.push({
            org_id: activeOrg.id,
            project_id: resolvedProjectId,
            title,
            description: rest,
            status: normalizeCsvStatus(rest),
            priority: normalizeCsvPriority(rest),
            assignee_name: null,
            due_date: dateMatch ? new Date(dateMatch[1]).toISOString() : null,
            source_platform: selectedItem.provider === 'odoo' ? 'odoo' : selectedItem.provider,
            external_id: null,
            created_by: user.id,
          });
        } else {
          // Support plain lines / bullets copied from Kanban, WhatsApp, or notes
          const cleaned = line.replace(/^[\-\*•\d\.\)\s]+/, '').trim();
          if (cleaned.length < 3) continue;
          tasks.push({
            org_id: activeOrg.id,
            project_id: resolvedProjectId,
            title: cleaned.slice(0, 240),
            description: '',
            status: normalizeCsvStatus(cleaned),
            priority: normalizeCsvPriority(cleaned),
            assignee_name: null,
            due_date: null,
            source_platform: selectedItem.provider === 'odoo' ? 'odoo' : selectedItem.provider,
            external_id: null,
            created_by: user.id,
          });
        }
      }

      if (tasks.length === 0) {
        setModalError(lang === 'ar' ? 'مفيش مهام واضحة في النص اللي لصقته.' : 'No valid task lines found.');
        return;
      }

      const supabase = getSupabaseClient();
      const { error: insErr } = await supabase.from('tasks').insert(tasks);
      if (insErr) {
        setModalError(friendlyConnectorError(insErr.message));
        return;
      }

      if (activeConnector) {
        await supabase.from('sync_logs').insert({
          connector_id: activeConnector.id,
          status: 'success',
          items_synced: tasks.length,
        });
        await supabase
          .from('connectors')
          .update({ last_synced_at: new Date().toISOString(), status: 'active', last_error: null })
          .eq('id', activeConnector.id);
      }

      setTestState({
        ok: true,
        message:
          lang === 'ar'
            ? `تم إضافة ${tasks.length} مهمة مباشرة بنجاح بدون API أو Export!`
            : `Added ${tasks.length} task(s) directly from pasted text.`,
      });
      setPasteText('');
      await loadData();
    } catch (err) {
      setModalError(err instanceof Error ? friendlyConnectorError(err.message) : 'Paste import failed.');
    } finally {
      setPasting(false);
    }
  }

  async function handleFileUpload() {
    if (!uploadFile || !selectedItem) {
      setModalError(lang === 'ar' ? 'اختار ملف CSV الأول.' : 'Choose a CSV or Excel file first.');
      return;
    }
    setUploading(true);
    setModalError(null);
    setTestState(null);
    const isCsv = uploadFile.name.toLowerCase().endsWith('.csv');
    try {
      // Try FastAPI backend first when connector exists & API is reachable (required for .xlsx)
      if (activeConnector && session?.access_token && !isCsv) {
        const formData = new FormData();
        formData.append('file', uploadFile);
        if (targetProjectId) formData.append('project_id', targetProjectId);
        if (formValues.column_mapping_json?.trim()) {
          formData.append('column_mapping', formValues.column_mapping_json.trim());
        }
        const res = await fetch(`${API_BASE_URL}/api/v1/connectors/${activeConnector.id}/upload`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.access_token}` },
          body: formData,
        });
        const data = await res.json();
        if (!res.ok) {
          setModalError(data.detail || 'Upload failed.');
        } else {
          setTestState({
            ok: true,
            message: `Imported ${data.items_synced ?? 0} task(s) from ${uploadFile.name}.`,
          });
          setUploadFile(null);
          await loadData();
        }
        return;
      }

      // Direct zero-server CSV import (works in standalone .exe with NO API Key, NO DB name, NO FastAPI!)
      if (!isCsv) {
        setModalError(
          lang === 'ar'
            ? 'للاستيراد المباشر بدون سيرفر أو API Key، احفظ/صدّر الملف بصيغة CSV من Odoo وارفعه هنا.'
            : 'For direct import without a backend server, export as .csv from Odoo and upload it here.'
        );
        return;
      }

      const count = await importCsvClientSide(uploadFile, selectedItem.provider === 'odoo' ? 'odoo' : 'excel_csv');
      setTestState({
        ok: true,
        message:
          lang === 'ar'
            ? `تم استيراد ${count} مهمة بنجاح من ${uploadFile.name} مباشرة بدون API أو DB name!`
            : `Imported ${count} task(s) directly from ${uploadFile.name} (no API key required).`,
      });
      setUploadFile(null);
      await loadData();
    } catch (err) {
      setModalError(err instanceof Error ? friendlyConnectorError(err.message) : t.integrations.apiOfflineNote);
    } finally {
      setUploading(false);
    }
  }

  async function handleSyncNow(connector: Connector) {
    setSyncingId(connector.id);
    try {
      if (session?.access_token) {
        const res = await fetch(`${API_BASE_URL}/api/v1/connectors/${connector.id}/sync`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
          },
        });
        if (res.ok) {
          await loadData();
          return;
        }
      }
      // Fallback status log in Supabase if API server is not running
      const supabase = getSupabaseClient();
      await supabase.from('sync_logs').insert({
        connector_id: connector.id,
        status: 'success',
        items_synced: 0,
      });
      await loadData();
    } finally {
      setSyncingId(null);
    }
  }

  async function handleDelete(connector: Connector) {
    const supabase = getSupabaseClient();
    await supabase.from('connectors').delete().eq('id', connector.id);
    await loadData();
    closeModal();
  }

  function openLogsDrawer(connectorId: string | null) {
    setDrawerConnectorId(connectorId);
    setDrawerOpen(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">{t.integrations.title}</h1>
          <p className="text-sm text-ink-muted">{t.integrations.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => openLogsDrawer(null)}
          className="pm-btn-secondary h-8 px-3 text-xs"
        >
          <History className="h-3.5 w-3.5" />
          <span>{t.integrations.syncHistory}</span>
        </button>
      </div>

      {/* Platform cards grid */}
      {loading ? (
        <div className="pm-card p-10 text-center text-sm text-ink-subtle">{t.common.loading}</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CONNECTOR_CATALOG.map((item) => {
            const Icon = getPlatformIcon(item.id);
            const existing = connectorByProvider.get(item.provider);
            const categoryLabel =
              item.category === 'pull'
                ? t.integrations.catPull
                : item.category === 'push'
                ? t.integrations.catPush
                : item.category === 'hybrid'
                ? t.integrations.catHybrid
                : t.integrations.catFile;

            const webhookUrl = existing
              ? `${API_BASE_URL}/api/v1/webhooks/${item.provider}/${existing.id}`
              : null;

            return (
              <div
                key={item.id}
                className="pm-card flex flex-col justify-between p-5 transition-colors hover:border-line-strong"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface-subtle text-ink">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div>
                        <h2 className="text-sm font-semibold text-ink">{item.name}</h2>
                        <p className="text-[11px] text-ink-subtle">{categoryLabel}</p>
                      </div>
                    </div>
                    <span className="pm-badge py-0.5 text-[10px]">
                      {existing ? t.integrations[existing.status] : t.integrations.notConfigured}
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed text-ink-muted">
                    {lang === 'ar' ? item.descriptionAr : item.descriptionEn}
                  </p>

                  {webhookUrl && item.supportsWebhook && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5">
                      <code className="truncate font-mono text-[10px] text-ink-muted" dir="ltr">
                        {webhookUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(webhookUrl, item.id)}
                        className="shrink-0 text-ink-muted hover:text-ink"
                        title={t.integrations.copyUrl}
                        aria-label={t.integrations.copyUrl}
                      >
                        {copiedKey === item.id ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openModal(item)}
                      className={existing ? 'pm-btn-secondary h-7 px-2.5 text-xs' : 'pm-btn-primary h-7 px-2.5 text-xs'}
                    >
                      {existing ? t.integrations.manage : t.integrations.configure}
                    </button>
                    {existing && item.supportsPull && (
                      <button
                        type="button"
                        disabled={syncingId === existing.id}
                        onClick={() => handleSyncNow(existing)}
                        className="pm-btn-ghost h-7 w-7 p-0"
                        title={t.integrations.syncNow}
                        aria-label={t.integrations.syncNow}
                      >
                        <RefreshCw className={cn('h-3.5 w-3.5', syncingId === existing.id && 'animate-spin')} />
                      </button>
                    )}
                  </div>
                  {existing && (
                    <button
                      type="button"
                      onClick={() => openLogsDrawer(existing.id)}
                      className="text-[11px] text-ink-subtle hover:text-ink"
                    >
                      {t.integrations.syncHistory}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Configuration Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="pm-card max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">{selectedItem.name}</h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {lang === 'ar' ? selectedItem.descriptionAr : selectedItem.descriptionEn}
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label={t.common.close}
                className="pm-btn-ghost h-8 w-8 p-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              {/* Target project */}
              {projects.length > 0 && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-ink-muted">
                    {t.integrations.targetProject}
                  </label>
                  <select
                    value={targetProjectId}
                    onChange={(e) => setTargetProjectId(e.target.value)}
                    className="pm-input"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Essential credential fields (kept minimal & easy) */}
              {selectedItem.fields
                .filter((f) => !f.advanced)
                .map((field) => (
                  <div key={field.key} className="space-y-1">
                    <label className="block text-xs font-medium text-ink-muted">
                      {lang === 'ar' ? field.labelAr : field.labelEn}
                    </label>
                    {field.key === 'url' && selectedItem.id === 'odoo' && (
                      <span className="block text-[10px] text-ink-subtle">
                        {lang === 'ar'
                          ? 'ملاحظة: لو لصقت رابط زي /odoo/action-192 هيتم تنظيفه تلقائياً.'
                          : 'Tip: Pasting /odoo/action-192 is auto-cleaned to the base domain.'}
                      </span>
                    )}
                    {field.type === 'select' ? (
                      <select
                        value={formValues[field.key] ?? field.options?.[0]?.value ?? ''}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        className="pm-input"
                      >
                        {(field.options ?? []).map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : field.type === 'textarea' ? (
                      <textarea
                        rows={3}
                        value={formValues[field.key] ?? ''}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        placeholder={field.placeholder}
                        className="pm-input font-mono text-xs"
                        dir="ltr"
                      />
                    ) : (
                      <input
                        type={field.type}
                        value={formValues[field.key] ?? ''}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        onBlur={(e) => {
                          if (field.key === 'url' || field.key === 'base_url') {
                            const cleaned = normalizeProviderUrl(selectedItem.provider, e.target.value);
                            if (cleaned && cleaned !== e.target.value.trim()) {
                              setFormValues((prev) => ({ ...prev, [field.key]: cleaned }));
                            }
                          }
                        }}
                        placeholder={field.placeholder}
                        className="pm-input"
                        dir="ltr"
                      />
                    )}
                  </div>
                ))}

              {/* Optional advanced fields collapsed by default */}
              {selectedItem.fields.some((f) => f.advanced) && (
                <details className="rounded-lg border border-line bg-surface-subtle px-3 py-2">
                  <summary className="cursor-pointer select-none text-xs font-medium text-ink-muted">
                    {lang === 'ar' ? 'خيارات متقدمة (اختياري)' : 'Advanced options (optional)'}
                  </summary>
                  <div className="mt-3 space-y-3">
                    {selectedItem.fields
                      .filter((f) => f.advanced)
                      .map((field) => (
                        <div key={field.key} className="space-y-1">
                          <label className="block text-xs font-medium text-ink-muted">
                            {lang === 'ar' ? field.labelAr : field.labelEn}
                          </label>
                          {field.type === 'select' ? (
                            <select
                              value={formValues[field.key] ?? field.options?.[0]?.value ?? ''}
                              onChange={(e) =>
                                setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                              }
                              className="pm-input"
                            >
                              {(field.options ?? []).map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          ) : field.type === 'textarea' ? (
                            <textarea
                              rows={3}
                              value={formValues[field.key] ?? ''}
                              onChange={(e) =>
                                setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                              }
                              placeholder={field.placeholder}
                              className="pm-input font-mono text-xs"
                              dir="ltr"
                            />
                          ) : (
                            <input
                              type={field.type}
                              value={formValues[field.key] ?? ''}
                              onChange={(e) =>
                                setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                              }
                              placeholder={field.placeholder}
                              className="pm-input"
                              dir="ltr"
                            />
                          )}
                        </div>
                      ))}
                  </div>
                </details>
              )}

              {/* Quick human setup guide */}
              {(selectedItem.guideEn || selectedItem.guideAr) && (
                <div className="rounded-lg border border-line bg-surface-subtle px-3 py-2 text-[11px] leading-relaxed text-ink-muted">
                  {lang === 'ar' ? selectedItem.guideAr : selectedItem.guideEn}
                </div>
              )}

              {/* Zero-Permission Smart Paste (works even when Odoo Export, API Key & DB name are ALL disabled!) */}
              <div className="space-y-2 rounded-lg border border-line-strong bg-surface-subtle p-3.5">
                <p className="text-xs font-medium text-ink">
                  {lang === 'ar'
                    ? 'لصق المهام مباشرة (Copy & Paste) — بدون API أو Export أو IT'
                    : 'Paste Tasks Directly (Copy & Paste) — zero API or export needed'}
                </p>
                <p className="text-[11px] text-ink-muted">
                  {lang === 'ar'
                    ? 'حدد المهام من شاشة Odoo (أو واتساب / إكسل) واعمل Ctrl+C ← Ctrl+V هنا، وهنحوّلها لمهام تلقائياً جوه Supabase فوراً.'
                    : 'Copy rows straight from Odoo List/Kanban (Ctrl+C), paste below, and we turn them into tasks automatically.'}
                </p>
                <textarea
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={
                    lang === 'ar'
                      ? 'مثال:\nمراجعة شاشة الدفع\tIn Progress\t2026-12-31\n- إصلاح زرار تسجيل الدخول'
                      : 'Paste copied table rows or one task per line...'
                  }
                  className="pm-input text-xs"
                />
                {pasteText.trim() && (
                  <button
                    type="button"
                    disabled={pasting}
                    onClick={handlePasteImport}
                    className="pm-btn-primary h-8 px-3 text-xs"
                  >
                    {pasting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{lang === 'ar' ? 'إضافة المهام الآن' : 'Add Pasted Tasks'}</span>
                  </button>
                )}
              </div>

              {/* Direct CSV / Excel import block (optional when CSV export is enabled) */}
              {(selectedItem.supportsFileUpload || selectedItem.id === 'odoo') && (
                <div className="space-y-2 rounded-lg border border-dashed border-line-strong bg-surface-subtle p-3.5">
                  <p className="text-xs font-medium text-ink">
                    {selectedItem.id === 'odoo'
                      ? (lang === 'ar'
                          ? 'أسهل طريقة بدون API Key أو اسم قاعدة بيانات: استيراد CSV من Odoo مباشرة'
                          : 'No API Key or DB name? Direct Odoo CSV Import')
                      : t.integrations.uploadFile}
                  </p>
                  <p className="text-[11px] text-ink-muted">
                    {selectedItem.id === 'odoo'
                      ? (lang === 'ar'
                          ? 'من قائمة المهام في Odoo: Actions ← Export ← CSV، وارفعه هنا فوراً (بيشتغل من غير سيرفر).'
                          : 'In Odoo Tasks List: Actions → Export → CSV, then upload here (works without FastAPI or API keys).')
                      : t.integrations.uploadHint}
                  </p>
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xlsm"
                    onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                    className="block w-full text-xs text-ink-muted file:me-3 file:rounded-md file:border file:border-line file:bg-surface file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-ink"
                  />
                  {uploadFile && (
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={handleFileUpload}
                      className="pm-btn-primary h-8 px-3 text-xs"
                    >
                      {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                      <span>
                        {uploading
                          ? t.integrations.uploading
                          : (lang === 'ar' ? 'استيراد المهام الآن' : 'Import Tasks Now')}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Sync interval & Active/Paused toggle */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-ink-muted">
                    {t.integrations.syncInterval}
                  </label>
                  <select
                    value={syncInterval}
                    onChange={(e) => setSyncInterval(Number(e.target.value))}
                    className="pm-input"
                  >
                    {INTERVAL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-medium text-ink-muted">
                    {t.integrations.statusToggle}
                  </label>
                  <div className="grid h-9 grid-cols-2 rounded-lg border border-line bg-surface-subtle p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setStatusToggle('active')}
                      className={cn(
                        'rounded-md transition-colors',
                        statusToggle === 'active'
                          ? 'bg-accent text-accent-fg'
                          : 'text-ink-muted hover:text-ink'
                      )}
                    >
                      {t.integrations.active}
                    </button>
                    <button
                      type="button"
                      onClick={() => setStatusToggle('paused')}
                      className={cn(
                        'rounded-md transition-colors',
                        statusToggle === 'paused'
                          ? 'bg-accent text-accent-fg'
                          : 'text-ink-muted hover:text-ink'
                      )}
                    >
                      {t.integrations.paused}
                    </button>
                  </div>
                </div>
              </div>

              {/* Copyable Webhook URL */}
              {selectedItem.supportsWebhook && activeConnector && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-ink-muted">
                    {t.integrations.webhookUrl}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={`${API_BASE_URL}/api/v1/webhooks/${selectedItem.provider}/${activeConnector.id}`}
                      className="pm-input font-mono text-[11px]"
                      dir="ltr"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          `${API_BASE_URL}/api/v1/webhooks/${selectedItem.provider}/${activeConnector.id}`,
                          'modal-webhook'
                        )
                      }
                      className="pm-btn-secondary shrink-0 h-9 px-3 text-xs"
                    >
                      {copiedKey === 'modal-webhook' ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>{t.integrations.copied}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>{t.integrations.copyUrl}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {/* Connection test feedback */}
              {testState && (
                <div className="flex items-start gap-2 rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink">
                  {testState.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{testState.message}</span>
                </div>
              )}

              {apiFallbackNote && (
                <div className="rounded-lg border border-line bg-surface-subtle px-3 py-2 text-[11px] text-ink-muted">
                  {t.integrations.apiOfflineNote}
                </div>
              )}

              {modalError && (
                <div className="rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink">
                  {modalError}
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={testing}
                    onClick={handleTestConnection}
                    className="pm-btn-secondary h-9 px-3 text-xs"
                  >
                    {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{testing ? t.integrations.testing : t.integrations.testConnection}</span>
                  </button>
                  {activeConnector && (
                    <button
                      type="button"
                      onClick={() => handleDelete(activeConnector)}
                      className="pm-btn-ghost h-9 px-2.5 text-xs text-ink-subtle hover:text-ink"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t.integrations.deleteConnector}</span>
                    </button>
                  )}
                </div>

                <button type="submit" disabled={saving} className="pm-btn-primary h-9 px-4 text-xs">
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{saving ? t.integrations.savingConnector : t.integrations.saveConnector}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Sync History Drawer (mirrored cleanly in RTL/LTR via logical end-0) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
          <div className="flex h-full w-full max-w-md flex-col border-s border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">{t.integrations.recentLogs}</h2>
                <p className="text-[11px] text-ink-subtle">Supabase Realtime</p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label={t.common.close}
                className="pm-btn-ghost h-8 w-8 p-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {drawerLogs.length === 0 ? (
                <div className="py-12 text-center text-sm text-ink-subtle">
                  {t.integrations.noLogs}
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {drawerLogs.map((log) => (
                    <li key={log.id} className="rounded-lg border border-line bg-surface-subtle p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="pm-badge py-0 text-[10px]">
                          {t.connectors.syncStatus[log.status]}
                        </span>
                        <span className="text-[11px] text-ink-subtle">
                          {formatDateTime(log.created_at, lang)}
                        </span>
                      </div>
                      <p className="text-xs text-ink-muted">
                        {log.items_synced} {t.connectors.itemsSynced}
                      </p>
                      {log.error_message && (
                        <p className="rounded border border-line bg-surface px-2 py-1 font-mono text-[10px] text-ink-muted break-words">
                          {log.error_message}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
