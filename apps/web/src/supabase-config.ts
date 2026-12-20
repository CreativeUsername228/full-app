type RawConfig = { url?: string; anonKey?: string; publishableKey?: string };
export type ConfigResult = { ok: true; url: string; key: string } | { ok: false; message: string };

function usableValue(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveSupabaseConfig(raw: RawConfig): ConfigResult {
  const url = usableValue(raw.url);
  const key = usableValue(raw.anonKey) || usableValue(raw.publishableKey);
  if (!url || /^(undefined|null)$/i.test(url)) return {ok:false,message:'Lipsește VITE_SUPABASE_URL. Configurează adresa proiectului Supabase pentru acest deployment.'};
  if (/^["']|["']$/.test(url) || /\s/.test(url)) return {ok:false,message:'VITE_SUPABASE_URL conține ghilimele sau spații nepermise. Introdu adresa completă, fără ghilimele.'};
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('invalid');
  } catch {
    return {ok:false,message:'VITE_SUPABASE_URL nu este un URL HTTP sau HTTPS valid. Verifică adresa proiectului în setările deploymentului.'};
  }
  if (!key || /^(undefined|null)$/i.test(key)) return {ok:false,message:'Lipsește cheia publicabilă Supabase. Configurează VITE_SUPABASE_ANON_KEY pentru acest deployment.'};
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key) && !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return {ok:false,message:'Cheia Supabase are un format nepermis. Folosește o cheie publicabilă sau anon, fără ghilimele ori spații.'};
  return {ok:true,url,key};
}
