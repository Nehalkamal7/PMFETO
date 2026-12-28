'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, LogOut } from 'lucide-react';
import { AuthShell } from '@/components/layout/auth-shell';
import { SetupBanner } from '@/components/ui/setup-banner';
import { useI18n } from '@/components/providers/i18n-provider';
import { useAuth } from '@/components/providers/auth-provider';
import { getSupabaseClient } from '@/lib/supabase/client';
import { slugifyWorkspace } from '@/lib/utils';
import type { Organization } from '@/lib/types';

export default function OnboardingPage() {
  const router = useRouter();
  const { t } = useI18n();
  const {
    user,
    configured,
    loading: authLoading,
    refreshWorkspaces,
    setActiveOrgId,
    signOut,
  } = useAuth();

  const [workspaceName, setWorkspaceName] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [workspaceSlug, setWorkspaceSlug] = useState('');
  const [firstProject, setFirstProject] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && configured && !user) {
      router.replace('/login');
    }
  }, [authLoading, configured, router, user]);

  function handleNameChange(value: string) {
    setWorkspaceName(value);
    if (!slugTouched) {
      setWorkspaceSlug(slugifyWorkspace(value));
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (!configured || !user) {
      setError(t.auth.errors.notConfigured);
      return;
    }

    const cleanName = workspaceName.trim();
    if (cleanName.length < 2) {
      setError(t.onboarding.error);
      return;
    }

    setSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      const { data: orgData, error: rpcError } = await supabase.rpc(
        'create_organization_with_owner',
        {
          p_name: cleanName,
          p_slug: workspaceSlug.trim() || null,
        }
      );

      if (rpcError || !orgData) {
        setError(rpcError?.message || t.onboarding.error);
        return;
      }

      const createdOrg = orgData as Organization;

      const projectName = firstProject.trim();
      if (projectName.length > 0) {
        await supabase.from('projects').insert({
          org_id: createdOrg.id,
          name: projectName,
          description: '',
          created_by: user.id,
        });
      }

      await refreshWorkspaces();
      setActiveOrgId(createdOrg.id);
      router.replace('/dashboard');
    } catch {
      setError(t.onboarding.error);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignOut() {
    await signOut();
    router.replace('/login');
  }

  return (
    <AuthShell>
      <div className="space-y-6">
        {!configured && <SetupBanner />}

        <div className="pm-card p-6 sm:p-8">
          <span className="pm-badge">{t.onboarding.stepBadge}</span>
          <h1 className="mt-3 text-xl font-semibold tracking-tight text-ink">
            {t.onboarding.title}
          </h1>
          <p className="mt-1.5 text-sm text-ink-muted">{t.onboarding.subtitle}</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="workspaceName" className="block text-xs font-medium text-ink-muted">
                {t.onboarding.workspaceName}
              </label>
              <input
                id="workspaceName"
                type="text"
                required
                minLength={2}
                value={workspaceName}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder={t.onboarding.workspaceNamePlaceholder}
                className="pm-input"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="workspaceSlug" className="block text-xs font-medium text-ink-muted">
                {t.onboarding.workspaceSlug}
              </label>
              <input
                id="workspaceSlug"
                type="text"
                value={workspaceSlug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setWorkspaceSlug(e.target.value.toLowerCase());
                }}
                placeholder="acme-product"
                className="pm-input font-mono text-xs"
                dir="ltr"
              />
              <p className="text-[11px] text-ink-subtle">{t.onboarding.workspaceSlugHint}</p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="firstProject" className="block text-xs font-medium text-ink-muted">
                {t.onboarding.firstProject}{' '}
                <span className="text-ink-subtle">({t.common.optional})</span>
              </label>
              <input
                id="firstProject"
                type="text"
                value={firstProject}
                onChange={(e) => setFirstProject(e.target.value)}
                placeholder={t.onboarding.firstProjectPlaceholder}
                className="pm-input"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-line-strong bg-surface-subtle px-3 py-2 text-xs text-ink"
              >
                {error}
              </div>
            )}

            <button type="submit" disabled={submitting} className="pm-btn-primary w-full">
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{submitting ? t.onboarding.creating : t.onboarding.submit}</span>
            </button>
          </form>

          {user && (
            <div className="mt-6 flex items-center justify-between border-t border-line pt-4 text-xs text-ink-subtle">
              <span className="truncate">{user.email}</span>
              <button type="button" onClick={handleSignOut} className="pm-btn-ghost h-7 px-2 text-xs">
                <LogOut className="h-3.5 w-3.5" />
                <span>{t.common.signOut}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </AuthShell>
  );
}
