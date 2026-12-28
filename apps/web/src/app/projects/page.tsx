'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ProjectDetailView } from '@/components/projects/project-detail-view';
import ProjectsPage from '@/app/dashboard/projects/page';

function ProjectsContent() {
  const params = useSearchParams();
  const projectId = params.get('id');

  if (!projectId) {
    return <ProjectsPage />;
  }
  return <ProjectDetailView projectId={projectId} />;
}

export default function ProjectsRoutePage() {
  return (
    <Suspense fallback={<div className="pm-card p-10 text-center text-sm text-ink-subtle">…</div>}>
      <ProjectsContent />
    </Suspense>
  );
}
