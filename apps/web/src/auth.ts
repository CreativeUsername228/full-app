import { t } from './nexus/i18n';
import { isTauri } from '@tauri-apps/api/core';
import { supabase, supabaseUrl } from './lib';
import { parseDesktopCallback } from './oauth-callback';

const redirect = 'gearvault://auth/callback';
const handledCodes = new Set<string>();
export class AuthStartError extends Error {}
export async function signIn() {
  if (!supabase) throw new AuthStartError(t('Configure the Supabase URL and publishable key.', 'Configurează URL-ul și cheia publicabilă Supabase.'));
  const desktop = isTauri();
  const { data, error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: desktop ? redirect : `${location.origin}/`, skipBrowserRedirect: desktop } });
  if (error) throw new AuthStartError(t('Supabase could not start sign-in. Check Google Auth settings.', 'Supabase nu a putut pregăti autentificarea. Verifică setările Google Auth.'));
  if (desktop) {
    if (!data.url) throw new AuthStartError(t('Supabase did not return a sign-in URL.', 'Supabase nu a returnat o adresă de autentificare.'));
    const oauthUrl = new URL(data.url);
    if (!supabaseUrl) throw new AuthStartError(t('The Supabase project URL is missing.', 'Adresa proiectului Supabase nu este configurată.'));
    const projectUrl = new URL(supabaseUrl);
    if (oauthUrl.protocol !== 'https:' || oauthUrl.origin !== projectUrl.origin || oauthUrl.pathname !== '/auth/v1/authorize') {
      throw new AuthStartError(t('The sign-in URL does not match the configured Supabase project.', 'Adresa de autentificare nu corespunde proiectului Supabase configurat.'));
    }
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    try { await openUrl(oauthUrl.href); }
    catch { throw new AuthStartError(t('Could not open your browser. Check your default browser and app permissions.', 'Browserul nu a putut fi deschis. Verifică browserul implicit și permisiunile aplicației.')); }
  }
}
export async function listenForCallback(onError: (message: string) => void) {
  if (!isTauri() || !supabase) return () => {};
  const client = supabase;
  const { onOpenUrl, getCurrent } = await import('@tauri-apps/plugin-deep-link');
  const handle = async (urls: string[]) => {
    for (const value of urls) {
      try {
        const callback = parseDesktopCallback(value);
        if (callback.type === 'ignore') continue;
        if (callback.type === 'error') { onError(t('Sign-in was cancelled or returned an invalid code. Try again.', 'Autentificarea a fost anulată sau nu a returnat un cod valid. Încearcă din nou.')); continue; }
        const { code } = callback;
        if (handledCodes.has(code)) continue;
        handledCodes.add(code);
        const { error } = await client.auth.exchangeCodeForSession(code);
        if (error) { handledCodes.delete(code); onError(t('Could not complete sign-in. Try again.', 'Autentificarea nu a putut fi finalizată. Încearcă din nou.')); }
      } catch { onError(t('Could not complete sign-in. Try again.', 'Autentificarea nu a putut fi finalizată. Încearcă din nou.')); }
    }
  };
  const unlisten = await onOpenUrl(handle);
  try {
    const initial = await getCurrent();
    if (initial) await handle(initial);
    return unlisten;
  } catch (error) {
    unlisten();
    throw error;
  }
}
