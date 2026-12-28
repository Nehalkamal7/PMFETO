export type UserRole = 'super_admin' | 'admin' | 'member';
export type OrgMemberRole = 'owner' | 'admin' | 'member';
export type Lang = 'en' | 'ar';
export type Theme = 'light' | 'dark';

export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done' | 'blocked';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type ConnectorStatus = 'active' | 'paused' | 'error' | 'disconnected';
export type SyncStatus = 'running' | 'success' | 'partial' | 'failed';

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  status?: 'active' | 'suspended';
  preferred_lang: Lang;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  owner_id: string | null;
  plan_tier: 'free';
  created_at: string;
  updated_at: string;
}

export interface OrganizationMember {
  id: string;
  org_id: string;
  user_id: string;
  role: OrgMemberRole;
  created_at: string;
}

export interface Project {
  id: string;
  org_id: string;
  name: string;
  description: string;
  status: 'active' | 'archived';
  color: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Task {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee_name: string | null;
  due_date: string | null;
  source_platform: string;
  external_id: string | null;
  metadata_json: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Connector {
  id: string;
  org_id: string;
  user_id: string | null;
  provider: string;
  status: ConnectorStatus;
  sync_interval_sec: number;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncLog {
  id: string;
  connector_id: string;
  org_id: string;
  status: SyncStatus;
  items_synced: number;
  error_message: string | null;
  created_at: string;
}

export interface AppSettings {
  id: number;
  feature_flags: Record<string, boolean>;
  enabled_connectors: string[];
  active_ai_provider: string;
  active_ai_model?: string;
  connector_defaults?: {
    default_sync_interval_sec?: number;
    max_requests_per_min?: number;
    max_retries?: number;
  };
  latest_desktop_version: string;
  download_url: string;
  maintenance_mode: boolean;
  updated_at: string;
}
