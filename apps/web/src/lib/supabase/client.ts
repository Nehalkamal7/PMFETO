import { createClient, type SupabaseClient } from '@supabase/supabase-js';

function cleanEnvValue(value: string | undefined): string {
  if (!value) return '';
  let cleaned = value.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

const supabaseUrl = cleanEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, '');
const supabaseAnonKey = cleanEnvValue(
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
);

const hasValidUrl = /^https?:\/\/.+/.test(supabaseUrl) && !supabaseUrl.includes('your-project-ref');
const hasValidKey =
  supabaseAnonKey.length > 0 && !supabaseAnonKey.includes('your-supabase-anon-key');

/**
 * Accepts both legacy Supabase `anon` JWT keys (eyJ...) and newer
 * publishable keys (sb_publishable_...).
 */
export const isSupabaseConfigured = hasValidUrl && hasValidKey;

let cachedClient: SupabaseClient | null = null;

/**
 * Singleton browser Supabase client using PKCE auth flow so it works identically
 * on web deployments and static Tauri desktop builds.
 */
export function getSupabaseClient(): SupabaseClient {
  if (!cachedClient) {
    cachedClient = createClient(
      supabaseUrl || 'http://localhost:54321',
      supabaseAnonKey || 'public-anon-key-placeholder',
      {
        auth: {
          flowType: 'pkce',
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
          storageKey: 'pmfetoai-auth',
        },
        realtime: {
          params: {
            eventsPerSecond: 10,
          },
        },
      }
    );
  }
  return cachedClient;
}

export const API_BASE_URL = cleanEnvValue(
  process.env.NEXT_PUBLIC_API_URL ?? 'https://pmfetoai-api.vercel.app'
).replace(/\/+$/, '');
