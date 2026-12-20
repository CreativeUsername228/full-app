import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Icon, Modal, type IconName } from '../ui';
import { bytes, resetTimer, toggleTimer, type Focus, type Notify } from './model';
import { useStored } from './storage';
import { Remove, ToolButton } from './personal';

type Audio = { volume: number; muted: boolean };
type Stats = {
  cpu: number | null; memory: number; available: number; uptime: number; battery: number | null;
  disks: { name: string; free: number; total: number }[]; audio: Audio | null;
};

export function useComputer(active: boolean, notify: Notify) {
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
    } catch { notify('Ieșirea audio implicită nu este disponibilă.', true); return false; }
  }

  async function launch(action: string) {
    try { await invoke('pc_action', { action }); return true; }
    catch { notify('Windows nu a putut porni acțiunea selectată.', true); return false; }
  }
  return { stats: failed ? null : stats, failed, setAudio, launch };
}

type Computer = ReturnType<typeof useComputer>;
type Plan = { id: string; name: string; active: boolean };

function usePowerPlans() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  useEffect(() => {
    function refresh() {
      invoke<Plan[]>('power_plans').then(setPlans).catch(() => setPlans([]));
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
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
      notify('Plan de alimentare activat.');
    } catch { notify('Windows nu a putut schimba planul de alimentare.', true); }
    finally { setBusy(false); }
  }
  if (!plans) return <p role="status">Citesc planurile disponibile…</p>;
  if (!plans.length) return <p>Windows nu a furnizat planurile de alimentare. Le poți verifica prin comanda Alimentare.</p>;
  const current = plans.find(plan => plan.active);
  const selected = plans.find(plan => plan.id === next) ?? current;
  return <div className="nx-source">
    <label>Plan activ · {current?.name ?? 'necunoscut'}
      <select disabled={busy} value={selected?.id ?? ''} onChange={event => setNext(event.target.value)}>
        {!current && <option value="">Alege un plan</option>}
        {plans.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    <button className="secondary" disabled={busy || !selected || selected.active} onClick={apply}>Activează planul</button>
  </div>;
}
const shortcuts = {
  downloads: ['Descărcări', 'import'], taskmanager: ['Task Manager', 'cpu'], snipping: ['Captură', 'screen'],
  calculator: ['Calculator', 'grid'], audio: ['Sunet', 'volume'], display: ['Ecran', 'screen'],
  desktop: ['Desktop', 'folder'], documents: ['Documente', 'folder'], notepad: ['Notepad', 'note'],
  mixer: ['Mixer audio', 'sliders'], info: ['Informații PC', 'help'], refresh: ['Rată de refresh', 'repeat'],
  startup: ['Pornire automată', 'workflow'], power: ['Alimentare', 'clock'], storage: ['Stocare', 'drive'],
  bluetooth: ['Bluetooth', 'convert'], network: ['Rețea', 'globe'], privacy: ['Confidențialitate', 'person'],
  focus: ['Notificări', 'timer'],
} as const satisfies Record<string, readonly [string, IconName]>;
type Action = keyof typeof shortcuts;
const actions = Object.keys(shortcuts) as Action[];

export function Shortcuts({ pc, short }: { pc: Computer; short?: boolean }) {
  return <div className="nx-shortcuts">
    {(short ? actions.slice(0,6) : actions).map(id => <button key={id} onClick={() => pc.launch(id)}>
      <Icon name={shortcuts[id][1]} />{shortcuts[id][0]}
    </button>)}
  </div>;
}

function Player({ pc, audio }: { pc: Computer; audio: Audio }) {
  const [preview, setPreview] = useState<number | null>(null);
  function commit() {
    if (preview !== null) {
      void pc.setAudio({ volume: preview });
      setPreview(null);
    }
  }
  return <div className="nx-player">
    <ToolButton icon={audio.muted ? 'mute' : 'volume'} label={audio.muted ? 'Activează sunetul' : 'Dezactivează sunetul'}
      onClick={() => pc.setAudio({ muted: !audio.muted })} />
    <input type="range" aria-label="Volum Windows" min="0" max="100" value={preview ?? audio.volume}
      onChange={e => setPreview(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
      onPointerCancel={() => setPreview(null)} />
    <span>{preview ?? audio.volume}%</span>
    <ToolButton icon="prev" label="Piesa precedentă" onClick={() => pc.launch('previous')} />
    <ToolButton icon="play" label="Redare sau pauză" onClick={() => pc.launch('play')} />
    <ToolButton icon="skip" label="Piesa următoare" onClick={() => pc.launch('next')} />
  </div>;
}

export function Health({ pc, full }: { pc: Computer; full?: boolean }) {
  const { stats } = pc;
  if (pc.failed) return <p role="alert">Nu am putut citi starea Windows. Încerc din nou automat.</p>;
  if (!stats) return <div className="nx-readings placeholder" role="status" aria-label="Citesc starea Windows"><i/><i/><i/><i/></div>;
  const memory = stats.memory - stats.available;
  return <div className="nx-health">
    <dl className="nx-readings">
      <div><dt><Icon name="cpu" />Procesor</dt><dd>{stats.cpu === null ? 'Se măsoară…' : Math.round(stats.cpu) + '%'}</dd></div>
      <div><dt><Icon name="box" />Memorie</dt><dd>{bytes(memory)} <small>/ {bytes(stats.memory)}</small></dd></div>
      {stats.disks.slice(0, full ? undefined : 1).map(disk =>
        <div key={disk.name}><dt><Icon name="drive" />Liber {disk.name}</dt><dd>{bytes(disk.free)} <small>/ {bytes(disk.total)}</small></dd></div>)}
      <div><dt><Icon name="clock" />De la pornire</dt><dd>{Math.floor(stats.uptime / 3600)} h {Math.floor(stats.uptime % 3600 / 60)} min</dd></div>
      {stats.battery !== null && <div><dt>Baterie</dt><dd>{stats.battery}%</dd></div>}
    </dl>
    {stats.audio ? <Player pc={pc} audio={stats.audio} /> : <p>Nu există o ieșire audio disponibilă.</p>}
  </div>;
}

type Mode = { id: string; name: string; actions: Action[]; volume: number | null; minutes: number; power?: Plan };
const presets: Mode[] = [
  { id: 'work', name: 'Lucru', actions: ['documents', 'notepad'], minutes: 25, volume: null },
  { id: 'game', name: 'Joc', actions: ['mixer', 'refresh'], minutes: 0, volume: null },
  { id: 'night', name: 'Seară', actions: ['display'], minutes: 0, volume: 12 },
];
type Run = { name: string; audio: Audio | null; timer: Focus | null; power?: Plan };
export function Modes({ pc, notify, timer, setTimer, namespace }: {
  pc: Computer; notify: Notify; timer: Focus; setTimer: (value: Focus) => void; namespace: string;
}) {
  const [plans, setPlans] = usePowerPlans();
  const [modes, setModes] = useStored(namespace + 'modes', presets, notify);
  const [previous, remember] = useStored<Run | null>(namespace + 'last-mode', null, notify);
  const [edit, setEdit] = useState<Mode | null>(null);
  const [run, setRun] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);

  async function activate(mode: Mode) {
    setBusy(true);
    try {
      const old = mode.volume === null ? null : (await invoke<Stats>('system_stats')).audio;
      if (!old && mode.volume !== null) return notify('Nu există un dispozitiv audio disponibil.', true);
      const power = mode.power && (await invoke<Plan[]>('power_plans')).find(item => item.active);
      if (mode.power && !power) return notify('Nu pot citi planul activ. Modul nu a pornit.', true);
      if (mode.power && mode.power.id !== power?.id) setPlans(await invoke<Plan[]>('switch_power', { id: mode.power.id }));
      if (old || mode.minutes || power) remember({ name: mode.name, audio: old, timer: mode.minutes ? timer : null, power });
      if (mode.volume !== null && !await pc.setAudio({ volume: mode.volume })) return;
      if (mode.minutes) setTimer(toggleTimer(resetTimer(mode.minutes), Date.now()));
      let failures = 0;
      for (const action of mode.actions) if (!await pc.launch(action)) failures++;
      if (!failures) notify('Mod pornit · ' + mode.name);
    } catch { notify('Windows nu a putut aplica setările acestui mod.', true); }
    finally { setBusy(false); setRun(null); }
  }

  async function restore() {
    if (!previous) return;
    setBusy(true);
    try {
      if (previous.power) setPlans(await invoke<Plan[]>('switch_power', { id: previous.power.id }));
      if (previous.audio && !await pc.setAudio({ volume: previous.audio.volume })) return;
      if (previous.timer) setTimer(previous.timer);
      remember(null);
      notify('Am restaurat setările anterioare. Ferestrele deschise rămân disponibile.');
    } catch { notify('Planul anterior nu a putut fi restaurat.', true); }
    finally { setBusy(false); }
  }

  return <div className="nx-stack">
    <div className="row nx-wrap">
      <p>Grupează comenzi Windows și pornește-le împreună.</p>
      <button className="primary" onClick={() => setEdit({ id: crypto.randomUUID(), name: '', actions: [], volume: null, minutes: 0 })}>
        <Icon name="add" />Mod nou
      </button>
    </div>
    {previous && <div className="nx-panel row nx-wrap">
      <span>{[previous.name, previous.audio && 'Volum anterior ' + previous.audio.volume + '%', previous.timer && 'Cronometru anterior', previous.power?.name].filter(Boolean).join(' · ')}</span>
      <button className="secondary" disabled={busy} onClick={restore}><Icon name="history" />Revino</button>
    </div>}
    {modes.map(mode => <section className="nx-panel nx-mode" key={mode.id}>
      <div><h2>{mode.name}</h2><p>{describe(mode)}</p></div>
      <div className="actions">
        <ToolButton icon="edit" label={'Editează ' + mode.name} onClick={() => setEdit(mode)} />
        <button className="secondary" disabled={busy} onClick={() => setRun(mode)}><Icon name="play" size={15}/>Pornește</button>
      </div>
    </section>)}
    {run && <Modal title={'Pornești modul „' + run.name + '”?'} busy={busy} onClose={() => setRun(null)}>
      <p>{describe(run)}</p>
      <p>Se deschid doar aplicațiile și setările selectate. Revenirea nu închide ferestrele.
        {!!run.minutes && ' Cronometrul curent va fi înlocuit.'}</p>
        {previous && (run.volume !== null || run.minutes > 0 || run.power) && <p>Acest mod va înlocui ultima opțiune de revenire.</p>}
      <button className="primary" disabled={busy} onClick={() => activate(run)}>Confirmă pornirea</button>
    </Modal>}
    {edit && <Modal title="Configurare mod" onClose={() => setEdit(null)}>
      <form className="nx-stack" onSubmit={e => {
        e.preventDefault();
        setModes([{ ...edit, name: edit.name.trim() }, ...modes.filter(m => m.id !== edit.id)]);
        setEdit(null);
      }}>
        <label>Nume mod<input required maxLength={50} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })}/></label>
        <div className="nx-pair">
          <label>Volum (%)<input type="number" min="0" max="100" value={edit.volume ?? ''} placeholder="Neschimbat"
            onChange={e => setEdit({ ...edit, volume: e.target.value === '' ? null : Number(e.target.value) })}/></label>
          <label>Cronometru<select value={edit.minutes} onChange={e => setEdit({ ...edit, minutes: Number(e.target.value) })}>
            <option value="0">Neschimbat</option><option value="25">25 min</option><option value="50">50 min</option>
          </select></label>
        </div>
        <label>Plan de alimentare<select value={edit.power?.id ?? ''} onChange={e => setEdit({ ...edit, power: plans?.find(item => item.id === e.target.value) })}>
          <option value="">Neschimbat</option>
          {plans?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <fieldset><legend>Deschide până la 5 elemente</legend>
          <div className="nx-pair">{actions.map(key => <label className="nx-check" key={key}>
            <input type="checkbox" checked={edit.actions.includes(key)} disabled={edit.actions.length >= 5 && !edit.actions.includes(key)}
              onChange={e => setEdit({ ...edit, actions: e.target.checked ? [...edit.actions, key] : edit.actions.filter(a => a !== key) })} />
            {shortcuts[key][0]}
          </label>)}</div>
        </fieldset>
        <div className="actions end">
          {modes.some(m => m.id === edit.id) && <Remove label={edit.name || 'modul'} onRemove={() => {
            setModes(modes.filter(m => m.id !== edit.id)); setEdit(null);
          }} />}
          <button className="primary" disabled={!edit.name.trim() || !describe(edit)}>Salvează modul</button>
        </div>
      </form>
    </Modal>}
  </div>;
}

function describe(mode: Mode) {
  return [...mode.actions.map(id => shortcuts[id][0]), mode.volume !== null && 'Volum ' + mode.volume + '%',
    mode.minutes > 0 && 'Focus ' + mode.minutes + ' min', mode.power?.name].filter(Boolean).join(' · ');
}
