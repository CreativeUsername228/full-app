import { language, t } from './nexus/i18n';
import React, { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { AuthStartError, listenForCallback, signIn } from './auth';
import { configurationError, supabase } from './lib';
import { Dashboard } from './nexus/dashboard';
import './style.css';
import './nexus/dashboard.css';

const Welcome = lazy(() => import('./welcome').then(module => ({ default: module.Welcome })));
const Workspace = lazy(() => import('./workspace').then(module => ({ default: module.Workspace })));

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!supabase);
  const [error, setError] = useState('');
  const [configNotice, setConfigNotice] = useState(configurationError);
  const [demo, setDemo] = useState(false);
  const [gaming, setGaming] = useState(() => {
    try { return sessionStorage.getItem('nexus:open-gaming') === '1'; }
    catch { return false; }
  });

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    let stop = () => {};
    listenForCallback(message => alive && setError(message))
      .then(unlisten => { if (alive) stop = unlisten; else unlisten(); })
      .catch(() => alive && setError(t("Desktop sign-in is unavailable.", "Callback-ul desktop nu este disponibil.")));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!alive) return;
      setSession(next);
      if (next) {
        setDemo(false);
        setError('');
      }
      setReady(true);
    });
    supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return;
      setSession(data.session);
      setReady(true);
      if (error) setError(t("Could not read the session.", "Sesiunea nu a putut fi citită."));
    }).catch(() => {
      if (alive) {
        setReady(true);
        setError(t("Could not read the session.", "Sesiunea nu a putut fi citită."));
      }
    });
    return () => {
      alive = false;
      stop();
      data.subscription.unsubscribe();
    };
  }, []);

  function home() {
    try { sessionStorage.removeItem('nexus:open-gaming'); } catch { /* Storage is optional. */ }
    setGaming(false);
    setDemo(false);
    setError('');
  }
  function login() {
    setError('');
    signIn().catch(cause => setError(cause instanceof AuthStartError ? cause.message : t("Could not start Google sign-in.", "Nu am putut deschide autentificarea Google.")));
  }
  if (!ready) return <main className="nx-launch" role="status">{t("Opening NEXUS…", "Se deschide NEXUS…")}</main>;
  return <Dashboard key={session?.user.id ?? 'local'} user={session?.user} login={login} hidden={gaming} home={home}
    gaming={() => {
      try { sessionStorage.setItem('nexus:open-gaming', '1'); } catch { /* Storage is optional. */ }
      setGaming(true);
      window.scrollTo(0,0);
    }}
    error={error || configNotice} clear={() => error ? setError('') : setConfigNotice('')}>
    {gaming && <Suspense fallback={<p className="nx-launch" role="status">{t("Loading Gaming Hub…", "Se încarcă Gaming Hub…")}</p>}>
      {session || demo ? <Workspace key={session?.user.id ?? 'demo'} user={session?.user} exitDemo={() => setDemo(false)} home={home} /> :
        <Welcome ready={ready} error={error} setError={setError} onDemo={() => setDemo(true)} home={home} />}
    </Suspense>}
  </Dashboard>;
}

document.documentElement.lang = language;
document.title = t('NEXUS · Personal dashboard', 'NEXUS · Panou personal');
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
