import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui';
import { bytes, duration, type Notify } from './model';
import { ToolButton } from './personal';
import { t } from './i18n';
import { playhead, type Track } from './control-model';
import { Clipboard, useClipboard } from './clipboard';
import { Cleanup, Laptop } from './maintenance';
import './controls.css';

type Audio = { volume: number; muted: boolean };
type Stats = {
  cpu: number | null; memory: number; available: number; uptime: number; battery: number | null;
  disks: { name: string; free: number; total: number }[]; audio: Audio | null;
};

export function useComputer(active: boolean, notify: Notify, namespace = 'local') {
  const clipboard = useClipboard(namespace);
  const [stats, setStats] = useState<Stats | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active) return;
    let alive = true, pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const sample = await invoke<Stats>('system_stats');
        if (alive) { setStats(sample); setFailed(false); }
      } catch { if (alive) setFailed(true); }
      finally { pending = false; }
    }
    void refresh();
    const handle = window.setInterval(refresh, 3000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      alive = false;
      window.clearInterval(handle);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [active]);

  async function setAudio(change: Partial<Audio>) {
    try {
      const audio = await invoke<Audio>('set_audio', change);
      setStats(current => current && { ...current, audio });
      return true;
    } catch { notify(t('The default audio output is unavailable.', 'Ieșirea audio implicită nu este disponibilă.'), true); return false; }
  }

  async function launch(action: string) {
    try { await invoke('pc_action', { action }); return true; }
    catch { notify(t('Windows could not perform the action.', 'Windows nu a putut porni acțiunea selectată.'), true); return false; }
  }
  return { stats: failed ? null : stats, failed, setAudio, launch, clipboard, notify };
}

type Computer = ReturnType<typeof useComputer>;
type Plan = { id: string; name: string; active: boolean };

function usePowerPlans() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  useEffect(() => {
    function refresh() {
      if (document.hidden) return;
      invoke<Plan[]>('power_plans').then(setPlans).catch(() => setPlans([]));
    }
    refresh();
    window.addEventListener('focus', refresh);
    const handle = window.setInterval(refresh, 7500);
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(handle); };
  }, []);
  return [plans, setPlans] as const;
}

export function PowerPlans({ notify }: { notify: Notify }) {
  const [plans, setPlans] = usePowerPlans();
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  async function apply() {
    setBusy(true);
    try {
      setPlans(await invoke<Plan[]>('switch_power', { id: next }));
      setNext('');
      notify(t('Power plan activated.', 'Plan de alimentare activat.'));
    } catch { notify(t('Windows could not change the power plan.', 'Windows nu a putut schimba planul de alimentare.'), true); }
    finally { setBusy(false); }
  }
  if (!plans) return <p role="status">{t('Reading power plans…', 'Citesc planurile disponibile…')}</p>;
  if (!plans.length) return <p>{t('Power plans are unavailable.', 'Planurile de alimentare nu sunt disponibile.')}</p>;
  const current = plans.find(plan => plan.active);
  const selected = plans.find(plan => plan.id === next) ?? current;
  return <div className="nx-source">
    <label>{t('Active plan', 'Plan activ')} · {current?.name ?? t('unknown', 'necunoscut')}
      <select disabled={busy} value={selected?.id ?? ''} onChange={event => setNext(event.target.value)}>
        {!current && <option value="">{t('Choose a plan', 'Alege un plan')}</option>}
        {plans.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    <button className="secondary" disabled={busy || !selected || selected.active} onClick={apply}>{t('Activate plan', 'Activează planul')}</button>
  </div>;
}

// Poll only while a native panel needs the data and serialize slow requests.
function usePoll(read: () => Promise<void>, interval: number) {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    let busy = false;
    async function refresh() {
      if (document.hidden || busy) return;
      busy = true;
      try { await latest.current(); }
      finally { busy = false; }
    }
    void refresh();
    const handle = window.setInterval(refresh, interval);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(handle); document.removeEventListener('visibilitychange', refresh); };
  }, [interval]);
}

function Level({ audio, title, apply, disabled }: {
  audio: Audio; title: string; apply: (change: Partial<Audio>) => void; disabled?: boolean;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  function commit() {
    if (preview !== null && preview !== audio.volume) apply({ volume: preview });
    setPreview(null);
  }
  return <>
    <ToolButton icon={audio.muted ? 'mute' : 'volume'} disabled={disabled}
      label={(audio.muted ? t('Unmute', 'Activează sunetul') : t('Mute', 'Dezactivează sunetul')) + ' · ' + title}
      onClick={() => apply({ muted: !audio.muted })} />
    <input type="range" aria-label={title} min="0" max="100" value={preview ?? audio.volume} disabled={disabled}
      onChange={event => setPreview(event.target.valueAsNumber)} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
      onPointerCancel={() => setPreview(null)} />
    <span>{preview ?? audio.volume}%</span>
  </>;
}

type Session = Audio & { id: string; name: string; active: boolean };
function Mixer({ notify }: { notify: Notify }) {
  const [apps, setApps] = useState<Session[] | null>();
  const [muted, setMuted] = useState<boolean | null>();
  const [pending, setPending] = useState(false);
  const version = useRef(0);
  usePoll(async () => {
    if (pending) return;
    const read = version.current;
    const [list, mute] = await Promise.all([
      invoke<Session[]>('audio_sessions').catch(() => null),
      invoke<boolean>('microphone').catch(() => null),
    ]);
    if (read === version.current) { setApps(list); setMuted(mute); }
  }, 3000);
  async function change(id?: string, value?: Partial<Audio>) {
    setPending(true);
    version.current++;
    try {
      if (id) setApps(await invoke<Session[]>('set_session', { id, ...value }));
      else setMuted(await invoke<boolean>('microphone', { muted: !muted }));
    } catch { notify(t('The audio device or session is no longer available.', 'Dispozitivul sau sesiunea audio nu mai este disponibilă.'), true); }
    finally { setPending(false); }
  }
  return <div className="nx-stack">
    <div className="row nx-wrap">
      <span>{t('Default microphone', 'Microfon implicit')}</span>
      <button className="secondary" aria-pressed={muted ?? undefined} disabled={pending || muted == null} onClick={() => change()}>
        {muted === undefined ? '…' : muted === null ? t('Unavailable', 'Indisponibil') :
          muted ? t('Unmute mic', 'Activează microfonul') : t('Mute mic', 'Oprește microfonul')}
      </button>
    </div>
    {apps === undefined ? <p role="status">{t('Reading sessions…', 'Citesc sesiunile…')}</p> :
      apps === null ? <p role="alert">{t('The mixer is unavailable on this output.', 'Mixerul nu este disponibil pentru această ieșire.')}</p> :
      !apps.length ? <p>{t('Start playback to see apps on this output.', 'Pornește redarea pentru a vedea aplicațiile de pe această ieșire.')}</p> :
      <div className="nx-mixer">{apps.map(app => {
        const title = app.id === 'system' ? t('System sounds', 'Sunete sistem') : app.name;
        return <div key={app.id} className="nx-player nx-audio-row">
          <strong>{title}{!app.active && <small> · {t('Idle', 'Inactiv')}</small>}</strong>
          <Level title={title} audio={app} apply={value => change(app.id, value)} disabled={pending}/>
        </div>;
      })}</div>}
  </div>;
}

export function Shortcuts({ pc, short }: { pc: Computer; short?: boolean }) {
  const tabs = {
    audio: [t('Mixer', 'Mixer'), 'volume'],
    clipboard: [t('Clipboard', 'Clipboard'), 'copy'],
    clean: [t('Quick clean', 'Curățare'), 'drive'],
    laptop: [t('Laptop', 'Laptop'), 'screen'],
  } as const;
  type Tab = keyof typeof tabs;
  const [tab, setTab] = useState<Tab>('audio');
  return <div className={'nx-controls nx-stack' + (short ? ' compact' : '')}>
    <div className="nx-tabs nx-wrap">{(Object.keys(tabs) as Tab[]).map(id =>
      <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
        <Icon name={tabs[id][1]} size={16}/>{tabs[id][0]}
      </button>)}
    </div>
    {tab === 'audio' && <Mixer notify={pc.notify}/>}
    {tab === 'clipboard' && <Clipboard history={pc.clipboard} notify={pc.notify}/>}
    {tab === 'clean' && <Cleanup/>}
    {tab === 'laptop' && <Laptop/>}
  </div>;
}

function Player({ pc, audio }: { pc: Computer; audio: Audio | null }) {
  const [track, setTrack] = useState<(Track & { at: number }) | null>(null);
  const [now, setNow] = useState(() => performance.now());
  usePoll(async () => {
    const last = track?.cover ? [track.title, track.artist] : undefined;
    const next = await invoke<Track | null>('now_playing', { last }).catch(() => null);
    const at = performance.now();
    const same = next && next.title === track?.title && next.artist === track.artist;
    setTrack(next && { ...next, at, cover: next.cover ?? (same ? track.cover : null) });
    setNow(at);
  }, 4000);
  const live = track?.playing && track.duration > 0;
  useEffect(() => {
    if (!live) return;
    const handle = window.setInterval(() => { if (!document.hidden) setNow(performance.now()); }, 1000);
    return () => window.clearInterval(handle);
  }, [live]);
  const elapsed = track ? playhead(track, (now - track.at) / 1000) : 0;
  return <>
    {track && <div className="nx-track">
      {track.cover && <img src={track.cover} alt="" width="56" height="56" />}
      <div>
        <strong>{track.title || track.artist}</strong>
        <small>{track.title && track.artist}</small>
        {track.duration > 0 && <div className="nx-position">
          <small>{duration(Math.floor(elapsed))}</small>
          <progress max={track.duration} value={elapsed} aria-label={t('Playback position', 'Poziție redare')}/>
          <small>{duration(Math.floor(track.duration))}</small>
        </div>}
      </div>
    </div>}
    <div className="nx-player">
      {audio ? <Level title={t('Windows volume', 'Volum Windows')} audio={audio} apply={pc.setAudio}/> :
        <p>{t('No audio output available.', 'Nu există o ieșire audio disponibilă.')}</p>}
      <ToolButton icon="prev" label={t('Previous track', 'Piesa precedentă')} onClick={() => pc.launch('previous')} />
      <ToolButton icon={track?.playing ? 'pause' : 'play'} label={t('Play or pause', 'Redare sau pauză')} onClick={() => pc.launch('play')} />
      <ToolButton icon="skip" label={t('Next track', 'Piesa următoare')} onClick={() => pc.launch('next')} />
    </div>
  </>;
}

export function Health({ pc, full }: { pc: Computer; full?: boolean }) {
  const { stats } = pc;
  if (pc.failed) return <p role="alert">{t('Windows metrics unavailable. Retrying…', 'Nu am putut citi starea Windows. Încerc din nou automat.')}</p>;
  if (!stats) return <div className="nx-readings placeholder" role="status" aria-label={t('Reading Windows metrics', 'Citesc starea Windows')}><i/><i/><i/><i/></div>;
  const memory = stats.memory - stats.available;
  return <div className="nx-health">
    <dl className="nx-readings">
      <div><dt><Icon name="cpu" />{t('CPU', 'Procesor')}</dt><dd>{stats.cpu === null ? t('Measuring…', 'Se măsoară…') : Math.round(stats.cpu) + '%'}</dd></div>
      <div><dt><Icon name="box" />{t('Memory', 'Memorie')}</dt><dd>{bytes(memory)} <small>/ {bytes(stats.memory)}</small></dd></div>
      {stats.disks.slice(0, full ? undefined : 1).map(disk =>
        <div key={disk.name}><dt><Icon name="drive" />{t('Free', 'Liber')} {disk.name}</dt><dd>{bytes(disk.free)} <small>/ {bytes(disk.total)}</small></dd></div>)}
      <div><dt><Icon name="clock" />{t('Uptime', 'De la pornire')}</dt><dd>{Math.floor(stats.uptime / 3600)} h {Math.floor(stats.uptime % 3600 / 60)} min</dd></div>
      {stats.battery !== null && <div><dt>{t('Battery', 'Baterie')}</dt><dd>{stats.battery}%</dd></div>}
    </dl>
    <Player pc={pc} audio={stats.audio} />
  </div>;
}
