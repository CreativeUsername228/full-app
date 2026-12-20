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
      .catch(() => alive && setError('Callback-ul desktop nu este disponibil.'));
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
      if (error) setError('Sesiunea nu a putut fi citită.');
    }).catch(() => {
      if (alive) {
        setReady(true);
        setError('Sesiunea nu a putut fi citită.');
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
    signIn().catch(cause => setError(cause instanceof AuthStartError ? cause.message : 'Nu am putut deschide autentificarea Google.'));
  }
  if (!ready) return <main className="nx-launch" role="status">Se deschide NEXUS…</main>;
  if (gaming) return <Suspense fallback={<p className="nx-launch" role="status">Se încarcă Gaming Hub…</p>}>
    {session || demo ? <Workspace key={session?.user.id ?? 'demo'} user={session?.user} exitDemo={() => setDemo(false)} home={home} /> :
      <Welcome ready={ready} error={error} setError={setError} onDemo={() => setDemo(true)} home={home} />}
  </Suspense>;
  return <Dashboard key={session?.user.id ?? 'local'} user={session?.user} login={login}
    gaming={() => {
      try { sessionStorage.setItem('nexus:open-gaming', '1'); } catch { /* Storage is optional. */ }
      setGaming(true);
      window.scrollTo(0,0);
    }}
    error={error || configurationError} clear={() => setError('')} />;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
