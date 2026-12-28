'use client';

import { Suspense } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { ProjectDetailView } from '@/components/projects/project-detail-view';

function WrapperInner() {
  const params = useParams<{ id?: string }>();
  const searchParams = useSearchParams();
  const queryId = searchParams.get('id');
  const routeId = params?.id && params.id !== 'overview' ? params.id : null;
  return <ProjectDetailView projectId={queryId ?? routeId} />;
}

export function ProjectDetailClientWrapper() {
  return (
    <Suspense fallback={<div className="pm-card p-10 text-center text-sm text-ink-subtle">…</div>}>
      <WrapperInner />
    </Suspense>
  );
}
