import { t } from './nexus/i18n';
import { useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { signIn, AuthStartError } from './auth';
import { configurationError } from './lib';
import { defaults } from './profiles';
import { Alert, Brand, Guide, Icon, games } from './ui';
import mouse from './mouse.webp';

function GoogleMark() {
  return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285f4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.75 3.27-8.09Z"/>
    <path fill="#34a853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.04-3.71 1.04a6.6 6.6 0 0 1-6.17-4.56H2.14v2.84A11 11 0 0 0 12 23Z"/>
    <path fill="#fbbc05" d="M5.83 14.06a6.6 6.6 0 0 1 0-4.12V7.1H2.14a11 11 0 0 0 0 9.8Z"/>
    <path fill="#ea4335" d="M12 5.38c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.6 10.6 0 0 0 12 1 11 11 0 0 0 2.14 7.1l3.69 2.84A6.6 6.6 0 0 1 12 5.38Z"/>
  </svg>;
}

function MouseFigure() {
  return <figure className="hardware" aria-label={t('Sample mouse settings', 'Exemplu de configurare a mouse-ului')}>
    <img src={mouse} alt={t('Gaming mouse with separate shell, sensor and base', 'Mouse de gaming cu carcasa, senzorul și baza separate')} width="1254" height="1254" fetchPriority="high" />
    <svg viewBox="0 0 600 520" className="guides" aria-hidden="true">
      <path d="M8 16h16M16 8v16M576 16h16m-8-8v16M8 504h16m-8-8v16M576 504h16m-8-8v16" />
      <path d="M206 134l-38-38H44M332 281l63 63h161" />
      <circle cx="206" cy="134" r="4" /><circle cx="332" cy="281" r="4" />
      <text x="44" y="86">{defaults.polling_rate} Hz</text>
      <text x="556" y="334" textAnchor="end">{defaults.dpi} DPI</text>
    </svg>
  </figure>;
}

export function Welcome({ ready, error, setError, onDemo, home }: {
  ready: boolean; error: string; setError: (message: string) => void; onDemo: () => void; home: () => void;
}) {
  const [starting, setStarting] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const desktop = isTauri();
  async function connect() {
    setStarting(true);
    setWaiting(false);
    setError('');
    try {
      await signIn();
      setWaiting(desktop);
    } catch (cause) {
      setError(cause instanceof AuthStartError ? cause.message : t('Could not start sign-in. Check your connection and try again.', 'Nu am putut porni autentificarea. Verifică conexiunea și încearcă din nou.'));
    } finally {
      setStarting(false);
    }
  }
  return <div className="welcome">
    <header className="row"><div className="actions"><button onClick={home}><Icon name="back" />NEXUS</button><Brand /></div><Guide /></header>
    <main className="hero">
      <div className="pitch">
        <h1>Gear <span>&amp;</span><br />Config Vault<span>.</span></h1>
        <p>{t('Keep your mouse settings, crosshair codes and config history together. Start locally with any game or sign in to share supported profiles.',
          'Păstrează setările mouse-ului, codurile de țintă și versiunile configurației la un loc. Adaugă orice joc local sau conectează-te pentru a partaja profilurile acceptate.')}</p>
        <div className="connect">
          <button className="google" disabled={!ready || starting || !!configurationError} onClick={connect}>
            <GoogleMark />{!ready ? t('Checking session…', 'Se verifică sesiunea…') : starting ? t('Opening Google…', 'Se deschide Google…') : t('Continue with Google', 'Continuă cu Google')}
          </button>
          <button className="try" onClick={onDemo} disabled={!ready || starting}>{t('Open local vault', 'Deschide seiful local')}<Icon name="next" /></button>
        </div>
        {waiting && !error && <p role="status">{t('Continue in your browser and allow it to reopen the app.', 'Continuă în browser și permite redeschiderea aplicației.')}</p>}
        {configurationError && <p role="alert">{configurationError}</p>}
        {error && <Alert message={error} dismiss={() => setError('')} />}
      </div>
      <MouseFigure />
    </main>
    <footer className="row">
      <div className="game-strip">{games.map(game => <span key={game}><Icon name={game} size={17} />{game}</span>)}</div>
      <span><Icon name={desktop ? 'screen' : 'globe'} size={16} />{t('Version', 'Versiune')} {desktop ? 'desktop' : 'web'}</span>
    </footer>
  </div>;
}
