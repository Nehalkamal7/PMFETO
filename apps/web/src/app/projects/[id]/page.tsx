import { ProjectDetailClientWrapper } from '@/components/projects/project-detail-wrapper';

export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: 'overview' }];
}

export default function DynamicProjectDetailPage() {
  return <ProjectDetailClientWrapper />;
}
