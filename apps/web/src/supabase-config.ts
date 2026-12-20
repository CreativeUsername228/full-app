import { t } from './nexus/i18n';
type RawConfig = { url?: string; anonKey?: string; publishableKey?: string };
export type ConfigResult = { ok: true; url: string; key: string } | { ok: false; message: string };

function usableValue(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveSupabaseConfig(raw: RawConfig): ConfigResult {
  const url = usableValue(raw.url);
  const key = usableValue(raw.anonKey) || usableValue(raw.publishableKey);
  if (!url || /^(undefined|null)$/i.test(url)) return {ok:false,message:t('VITE_SUPABASE_URL is missing. Set the Supabase project URL for this deployment.', 'Lipsește VITE_SUPABASE_URL. Configurează adresa proiectului Supabase pentru acest deployment.')};
  if (/^["']|["']$/.test(url) || /\s/.test(url)) return {ok:false,message:t('VITE_SUPABASE_URL contains quotes or spaces. Enter the full URL without quotes.', 'VITE_SUPABASE_URL conține ghilimele sau spații nepermise. Introdu adresa completă, fără ghilimele.')};
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('invalid');
  } catch {
    return {ok:false,message:t('VITE_SUPABASE_URL is not a valid HTTP or HTTPS URL. Check the project URL in deployment settings.', 'VITE_SUPABASE_URL nu este un URL HTTP sau HTTPS valid. Verifică adresa proiectului în setările deploymentului.')};
  }
  if (!key || /^(undefined|null)$/i.test(key)) return {ok:false,message:t('Supabase publishable key missing. Configure VITE_SUPABASE_ANON_KEY for this deployment.', 'Lipsește cheia publicabilă Supabase. Configurează VITE_SUPABASE_ANON_KEY pentru acest deployment.')};
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key) && !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return {ok:false,message:t('The Supabase key format is invalid. Use a publishable or anon key without quotes or spaces.', 'Cheia Supabase are un format nepermis. Folosește o cheie publicabilă sau anon, fără ghilimele ori spații.')};
  return {ok:true,url,key};
}
