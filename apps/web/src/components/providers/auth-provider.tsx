'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { useI18n } from '@/components/providers/i18n-provider';
import type { Lang, Organization, Profile } from '@/lib/types';

const ACTIVE_ORG_STORAGE_KEY = 'pmfetoai-active-org';

function serializeSupabaseError(
  error: unknown,
  httpStatus?: number,
  statusText?: string
): { logPayload: Record<string, unknown>; readable: string } {
  const errObj = (error && typeof error === 'object' ? error : {}) as Record<string, unknown>;
  const message =
    typeof errObj.message === 'string' && errObj.message
      ? errObj.message
      : error instanceof Error
      ? error.message
      : '';
  const code = typeof errObj.code === 'string' ? errObj.code : undefined;
  const details = typeof errObj.details === 'string' ? errObj.details : undefined;
  const hint = typeof errObj.hint === 'string' ? errObj.hint : undefined;
  const name = typeof errObj.name === 'string' ? errObj.name : undefined;
  const status = typeof errObj.status === 'number' ? errObj.status : httpStatus;

  let rawJson = '';
  try {
    rawJson = JSON.stringify(error, Object.getOwnPropertyNames(error ?? {}));
  } catch {
    rawJson = String(error);
  }

  const logPayload: Record<string, unknown> = {
    name,
    message,
    code,
    details,
    hint,
    status,
    statusText: statusText || undefined,
    raw: rawJson,
  };

  const parts = [
    message,
    details,
    hint,
    code ? `[${code}]` : '',
    typeof status === 'number' && status >= 400 ? `(HTTP ${status}${statusText ? ` ${statusText}` : ''})` : '',
  ].filter(Boolean);

  const readable =
    parts.length > 0
      ? parts.join(' — ')
      : rawJson && rawJson !== '{}'
      ? rawJson
      : 'Unknown Supabase error (check browser Network tab for the /rest/v1/organizations response).';

  return { logPayload, readable };
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  organizations: Organization[];
  activeOrg: Organization | null;
  loading: boolean;
  workspacesLoaded: boolean;
  workspaceError: string | null;
  configured: boolean;
  setActiveOrgId: (orgId: string) => void;
  registerOrganization: (org: Organization) => void;
  refreshWorkspaces: () => Promise<Organization[]>;
  refreshProfile: () => Promise<void>;
  updatePreferredLang: (lang: Lang) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { setLang } = useI18n();
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [workspacesLoaded, setWorkspacesLoaded] = useState<boolean>(!isSupabaseConfigured);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const loadProfile = useCallback(
    async (userId: string) => {
      const supabase = getSupabaseClient();
      const { data, error, status, statusText } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (error) {
        const { logPayload, readable } = serializeSupabaseError(error, status, statusText);
        console.error(`[pmfetoai] Failed to load profile: ${readable}`, JSON.stringify(logPayload));
        return;
      }

      if (data) {
        const loadedProfile = data as Profile;
        setProfile(loadedProfile);
        if (loadedProfile.preferred_lang === 'ar' || loadedProfile.preferred_lang === 'en') {
          setLang(loadedProfile.preferred_lang);
        }
      }
    },
    [setLang]
  );

  const loadOrganizations = useCallback(async (): Promise<Organization[]> => {
    const supabase = getSupabaseClient();
    const {
      data: { session: liveSession },
    } = await supabase.auth.getSession();

    if (!liveSession?.user) {
      setWorkspacesLoaded(true);
      return [];
    }

    const { data, error, status, statusText } = await supabase
      .from('organizations')
      .select('*')
      .order('created_at', { ascending: true });

    if (error) {
      const { logPayload, readable } = serializeSupabaseError(error, status, statusText);
      console.error(
        `[pmfetoai] Failed to load organizations: ${readable}`,
        JSON.stringify(logPayload)
      );
      setWorkspaceError(readable);
      setWorkspacesLoaded(true);
      return [];
    }

    const orgs = (data ?? []) as Organization[];
    setWorkspaceError(null);
    setOrganizations(orgs);
    setWorkspacesLoaded(true);
    setActiveOrgIdState((current) => {
      let preferred = current;
      if (!preferred) {
        try {
          preferred = window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
        } catch {
          preferred = null;
        }
      }
      if (preferred && orgs.some((o) => o.id === preferred)) {
        return preferred;
      }
      return orgs[0]?.id ?? null;
    });
    return orgs;
  }, []);

  const registerOrganization = useCallback((org: Organization) => {
    setWorkspaceError(null);
    setWorkspacesLoaded(true);
    setOrganizations((prev) => {
      const exists = prev.some((item) => item.id === org.id);
      return exists ? prev.map((item) => (item.id === org.id ? org : item)) : [...prev, org];
    });
    setActiveOrgIdState(org.id);
    try {
      window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, org.id);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      setWorkspacesLoaded(true);
      return;
    }

    const supabase = getSupabaseClient();
    let mounted = true;

    async function bootstrap() {
      try {
        const {
          data: { session: initialSession },
        } = await supabase.auth.getSession();

        if (!mounted) return;
        setSession(initialSession);
        setUser(initialSession?.user ?? null);

        if (initialSession?.user) {
          await Promise.all([loadProfile(initialSession.user.id), loadOrganizations()]);
        } else {
          setWorkspacesLoaded(true);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }

    bootstrap();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);

      if (event === 'SIGNED_OUT' || !nextSession?.user) {
        setProfile(null);
        setOrganizations([]);
        setActiveOrgIdState(null);
        setWorkspaceError(null);
        setWorkspacesLoaded(true);
      } else if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
        await Promise.all([loadProfile(nextSession.user.id), loadOrganizations()]);
      }
      setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadOrganizations, loadProfile]);

  const setActiveOrgId = useCallback((orgId: string) => {
    setActiveOrgIdState(orgId);
    try {
      window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, orgId);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const refreshWorkspaces = useCallback(async () => {
    if (!isSupabaseConfigured) return [];
    const supabase = getSupabaseClient();
    const {
      data: { session: currentSession },
    } = await supabase.auth.getSession();
    if (!currentSession?.user) return [];
    return loadOrganizations();
  }, [loadOrganizations]);

  const refreshProfile = useCallback(async () => {
    if (!isSupabaseConfigured || !user) return;
    await loadProfile(user.id);
  }, [loadProfile, user]);

  const updatePreferredLang = useCallback(
    async (nextLang: Lang) => {
      setLang(nextLang);
      if (!isSupabaseConfigured || !user) return;
      const supabase = getSupabaseClient();
      const { data } = await supabase
        .from('profiles')
        .update({ preferred_lang: nextLang })
        .eq('id', user.id)
        .select('*')
        .maybeSingle();
      if (data) setProfile(data as Profile);
    },
    [setLang, user]
  );

  const signOut = useCallback(async () => {
    if (isSupabaseConfigured) {
      const supabase = getSupabaseClient();
      await supabase.auth.signOut();
    }
    try {
      window.localStorage.removeItem(ACTIVE_ORG_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
    setSession(null);
    setUser(null);
    setProfile(null);
    setOrganizations([]);
    setActiveOrgIdState(null);
    setWorkspaceError(null);
    setWorkspacesLoaded(true);
  }, []);

  const activeOrg = useMemo(() => {
    if (!organizations.length) return null;
    return organizations.find((org) => org.id === activeOrgId) ?? organizations[0];
  }, [activeOrgId, organizations]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile,
      organizations,
      activeOrg,
      loading,
      workspacesLoaded,
      workspaceError,
      configured: isSupabaseConfigured,
      setActiveOrgId,
      registerOrganization,
      refreshWorkspaces,
      refreshProfile,
      updatePreferredLang,
      signOut,
    }),
    [
      session,
      user,
      profile,
      organizations,
      activeOrg,
      loading,
      workspacesLoaded,
      workspaceError,
      setActiveOrgId,
      registerOrganization,
      refreshWorkspaces,
      refreshProfile,
      updatePreferredLang,
      signOut,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
