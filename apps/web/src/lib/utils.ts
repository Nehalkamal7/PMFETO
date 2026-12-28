import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function slugifyWorkspace(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug.length >= 3 ? slug : 'workspace';
}

export function formatRelativeDate(value: string | null, lang: 'en' | 'ar'): string {
  if (!value) return lang === 'ar' ? 'غير محدد' : '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatDateTime(value: string | null, lang: 'en' | 'ar'): string {
  if (!value) return lang === 'ar' ? 'لم تتم المزامنة بعد' : 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
