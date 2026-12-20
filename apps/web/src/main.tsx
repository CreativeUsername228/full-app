import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@supabase/supabase-js';
import { listenForCallback } from './auth';
import { supabase } from './lib';
import { Welcome } from './welcome';
import { Workspace } from './workspace';
import './style.css';

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!supabase);
  const [error, setError] = useState('');
  const [demo, setDemo] = useState(false);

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

  if (session || demo) {
    return <Workspace key={session?.user.id ?? 'demo'} user={session?.user} exitDemo={() => setDemo(false)} />;
  }
  return <Welcome ready={ready} error={error} setError={setError} onDemo={() => setDemo(true)} />;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
