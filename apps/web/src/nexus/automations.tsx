import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { Icon, Modal } from '../ui';
import { language, locale, t } from './i18n';
import { reorder, type Notify } from './model';
import { Remove, ToolButton } from './personal';
import {
  actions, basename, blankScene, modeName, validCondition, validScene,
  type Action, type Changes, type Condition, type Game, type Mode, type Open, type Options, type Plan, type Scene,
} from './rules';
import { explain, useAutomations } from './use-automations';
import './automations.css';

export { useAutomations };

type Automation = ReturnType<typeof useAutomations>;
const unchanged = t('Unchanged', 'Neschimbat');
const unavailable = t('Unavailable', 'Indisponibil');
const remove = t('Remove', 'Elimină');
const choose = t('Choose an app', 'Alege o aplicație');
const volume = t('Volume', 'Volum');
const brightness = t('Brightness', 'Luminozitate');
const warmth = t('Warm filter', 'Filtru cald');
const quiet = t('Windows Focus', 'Concentrare Windows');
const conditions: Record<Condition['kind'], string> = {
  running: t('Process running', 'Proces pornit'), stopped: t('Process absent', 'Proces oprit'),
  below: t('Battery below', 'Baterie sub'), above: t('Battery above', 'Baterie peste'),
  plugged: t('Plugged in', 'La priză'), battery: t('On battery', 'Pe baterie'),
  hours: t('Time window', 'Interval orar'), days: t('Day of week', 'Zi din săptămână'),
};
const actionNames: Record<Action, string> = {
  documents: t('Documents', 'Documente'), downloads: t('Downloads', 'Descărcări'), desktop: 'Desktop',
  calculator: t('Calculator', 'Calculator'), notepad: 'Notepad', taskmanager: 'Task Manager',
  snipping: t('Screen capture', 'Captură de ecran'), info: t('System information', 'Informații sistem'),
  play: t('Play / pause', 'Redare / pauză'), next: t('Next track', 'Piesa următoare'), previous: t('Previous track', 'Piesa precedentă'),
};
const weekdays = [1, 2, 3, 4, 5, 6, 0];
const dayName = (day: number) => new Date(2024, 0, 7 + day).toLocaleDateString(locale, { weekday: 'short' });
const conditionText = (item: Condition) => {
  const detail = item.kind === 'hours' ? item.start + '–' + item.end :
    item.kind === 'days' ? item.days.map(dayName).join(', ') :
      'value' in item ? item.value + (typeof item.value === 'number' ? '%' : '') : '';
  return [conditions[item.kind], detail].filter(Boolean).join(' ');
};
function describe(scene: Scene, plans: Plan[]) {
  const c = scene.changes;
  return [
    c.power && (plans.find(p => p.id === c.power)?.name ?? t('Power plan', 'Plan de alimentare')),
    c.mode && modeName(c.mode), c.volume !== undefined && volume + ' ' + c.volume + '%',
    c.muted !== undefined && (c.muted ? t('Mute output', 'Oprește sunetul') : t('Enable output', 'Activează sunetul')),
    c.mic !== undefined && (c.mic ? t('Mute mic', 'Oprește microfonul') : t('Enable mic', 'Activează microfonul')),
    c.minutes && 'Focus ' + c.minutes + ' min', c.quiet && quiet,
    c.brightness !== undefined && brightness + ' ' + c.brightness + '%',
    c.warm !== undefined && warmth + ' ' + c.warm + '%',
    ...scene.open.map(item => item.kind === 'action' ? actionNames[item.value] :
      item.kind === 'program' ? basename(item.value) : item.value),
    scene.game?.process,
  ].filter(Boolean).join(' · ');
}

function useOptions(notify: Notify) {
  const [options, setOptions] = useState<Options | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(n => n + 1);
  useEffect(() => {
    let alive = true;
    invoke<Plan[]>('power_plans').then(items => { if (alive) setPlans(items); }).catch(() => {
      if (alive) notify(explain('power'), true);
    });
    invoke<Options>('display_options').then(value => { if (alive) setOptions(value); }).catch(() => {
      if (alive) {
        setOptions({ current: null, modes: [], brightness: null, panel: false, warm: null, quiet: false });
        notify(explain('display'), true);
      }
    });
    window.addEventListener('nexus-scene', refresh);
    return () => { alive = false; window.removeEventListener('nexus-scene', refresh); };
  }, [revision, notify]);
  return { options, plans, refresh };
}

function ModeField({ options, mode, change, optional }: {
  options: Options; mode?: Mode; change: (mode?: Mode) => void; optional?: boolean;
}) {
  return <label>{t('Resolution & refresh rate', 'Rezoluție și frecvență')}
    <select disabled={!options.modes.length} value={mode ? modeName(mode) : ''}
      onChange={event => change(options.modes.find(item => modeName(item) === event.target.value))}>
      {(optional || !options.modes.length) && <option value="">{options.modes.length ? unchanged : unavailable}</option>}
      {mode && !options.modes.some(item => modeName(item) === modeName(mode)) &&
        <option value={modeName(mode)} disabled>{modeName(mode)} · {unavailable}</option>}
      {options.modes.map(item => <option key={modeName(item)}>{modeName(item)}</option>)}
    </select>
  </label>;
}

export function DisplayControls({ notify }: { notify: Notify }) {
  const { options, refresh } = useOptions(notify);
  const [pending, change] = useState<Changes>({});
  const [preview, setPreview] = useState<{ ticket: number; end: number } | null>(null);
  const [time, setTime] = useState(15);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!preview) return;
    const interval = window.setInterval(() => {
      const left = Math.ceil((preview.end - Date.now()) / 1000);
      setTime(left);
      if (left <= 0) { setPreview(null); change({}); refresh(); }
    }, 250);
    return () => window.clearInterval(interval);
  }, [preview]);

  async function apply() {
    setBusy(true);
    try {
      const ticket = await invoke<number>('set_display', { ...pending });
      setTime(15);
      setPreview({ ticket, end: Date.now() + 15000 });
    } catch (error) { notify(explain(error), true); }
    finally { setBusy(false); }
  }
  async function confirm(keep: boolean) {
    if (!preview) return;
    setBusy(true);
    try { await invoke('confirm_display', { ticket: preview.ticket, keep }); }
    catch (error) { notify(explain(error), true); }
    finally { setBusy(false); setPreview(null); change({}); refresh(); }
  }

  if (!options) return <p role="status">{t('Reading display modes…', 'Citesc modurile de afișare…')}</p>;
  const fields = [['brightness', brightness], ['warm', warmth]] as const;
  return <div className="nx-stack">
    <div className="auto-fields">
      <ModeField options={options} mode={pending.mode ?? options.current ?? undefined} change={mode => change({ ...pending, mode })} />
      {fields.map(([key, label]) => <label key={key}>{label} · {options[key] === null ? unavailable : (pending[key] ?? options[key]) + '%'}
        <input type="range" disabled={options[key] === null} min="0" max="100" value={pending[key] ?? options[key] ?? 0}
          onChange={event => change({ ...pending, [key]: Number(event.target.value) })} />
      </label>)}
    </div>
    <div className="row nx-wrap">
      <p>{options.panel ? t('Brightness controls the laptop panel via WMI.', 'Luminozitatea controlează ecranul laptopului prin WMI.') :
        options.brightness !== null ? t('Primary display brightness via DDC/CI.', 'Luminozitatea ecranului principal prin DDC/CI.') :
        t('Brightness requires DDC/CI or a supported laptop panel.', 'Luminozitatea necesită DDC/CI sau un ecran de laptop compatibil.')}
        {' '}{t('The warm filter uses the display driver until you exit.', 'Filtrul cald folosește driverul video până la închiderea aplicației.')}</p>
      <button className="secondary" disabled={busy || !Object.keys(pending).length} onClick={apply}>
        {t('Preview for 15 seconds', 'Testează 15 secunde')}
      </button>
    </div>
    {preview && <Modal title={t('Keep these settings?', 'Păstrezi setările?')} busy={busy} onClose={() => confirm(false)}>
      <p>{t('Windows will revert in ', 'Windows revine în ')}{Math.max(0, time)} s</p>
      <div className="actions end">
        <button className="secondary" disabled={busy} onClick={() => confirm(false)}>{t('Revert', 'Revino')}</button>
        <button className="primary" disabled={busy} onClick={() => confirm(true)}>{t('Keep changes', 'Păstrează')}</button>
      </div>
    </Modal>}
  </div>;
}

function initialCondition(kind: Condition['kind']): Condition {
  switch (kind) {
    case 'running': case 'stopped': return { kind, value: '' };
    case 'below': case 'above': return { kind, value: kind === 'below' ? 25 : 80 };
    case 'hours': return { kind, start: '09:00', end: '17:00' };
    case 'days': return { kind, days: weekdays.slice(0, 5) };
    default: return { kind };
  }
}
function ConditionRow({ item, change, drop }: { item: Condition; change: (item: Condition) => void; drop: () => void }) {
  return <div className="auto-condition">
    <div className="row">
      <select aria-label={t('Condition', 'Condiție')} value={item.kind}
        onChange={e => change(initialCondition(e.target.value as Condition['kind']))}>
        {Object.entries(conditions).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select>
      <ToolButton icon="close" label={remove} onClick={drop} />
    </div>
    {(item.kind === 'running' || item.kind === 'stopped') && <input required aria-label={t('Process name', 'Nume proces')}
      placeholder="game.exe" maxLength={255} value={item.value} onChange={e => change({ ...item, value: e.target.value })} />}
    {(item.kind === 'below' || item.kind === 'above') && <label>{t('Threshold (%)', 'Prag (%)')}
      <input required type="number" min={item.kind === 'below' ? 1 : 0} max={item.kind === 'above' ? 99 : 100}
        value={item.value} onChange={e => change({ ...item, value: Number(e.target.value) })} />
    </label>}
    {item.kind === 'hours' && <div className="nx-pair">
      <label>{t('From', 'De la')}<input type="time" required value={item.start} onChange={e => change({ ...item, start: e.target.value })}/></label>
      <label>{t('Until', 'Până la')}<input type="time" required value={item.end} onChange={e => change({ ...item, end: e.target.value })}/></label>
    </div>}
    {item.kind === 'days' && <div className="auto-days">{weekdays.map(day =>
      <button type="button" key={day} aria-pressed={item.days.includes(day)}
        onClick={() => change({ ...item, days: item.days.includes(day) ? item.days.filter(n => n !== day) : [...item.days, day] })}>
        {dayName(day)}
      </button>)}</div>}
    {!validCondition(item) && <small>{t('Complete this condition.', 'Completează această condiție.')}</small>}
  </div>;
}

function Conditions({ scene, change }: { scene: Scene; change: (patch: Partial<Scene>) => void }) {
  const rows = scene.conditions;
  return <div className="nx-stack">
    {!rows.length ? <p>{t('Run on demand, or add a condition to automate this scene.', 'Pornește manual sau adaugă o condiție pentru automatizare.')}</p> :
      <label className="nx-check"><input type="checkbox" checked={scene.enabled} onChange={e => change({ enabled: e.target.checked })}/>
        {t('Run when matched', 'Pornește la îndeplinirea condițiilor')}</label>}
    {rows.length > 1 && <select aria-label={t('Match conditions', 'Potrivire condiții')} value={scene.any ? 'any' : 'all'}
      onChange={e => change({ any: e.target.value === 'any' })}>
      <option value="all">{t('All conditions', 'Toate condițiile')}</option>
      <option value="any">{t('Any condition', 'Oricare condiție')}</option>
    </select>}
    {rows.map((row, index) => <ConditionRow key={index} item={row}
      change={value => change({ conditions: rows.map((r, i) => index === i ? value : r) })}
      drop={() => change({ conditions: rows.filter((_, i) => i !== index) })} />)}
    <button type="button" className="secondary" onClick={() => change({ conditions: [...rows, initialCondition('running')] })}>
      <Icon name="add" />{t('Add condition', 'Adaugă condiție')}
    </button>
    {rows.length > 0 && !scene.game && <label className="nx-check">
      <input type="checkbox" checked={scene.restore} onChange={e => change({ restore: e.target.checked })} />
      {t('Restore when conditions stop matching', 'Restabilește setările când condițiile nu se mai aplică')}
    </label>}
  </div>;
}

type Pick = (picked: (path: string) => void) => void;
function Launcher({ game, change, pick }: { game: Game; change: (next: Game) => void; pick: Pick }) {
  return <div className="auto-condition">
    <div className="auto-fields">
      <label>{t('Launch with', 'Pornește prin')}
        <select value={game.kind} onChange={e => change({ ...game, kind: e.target.value as Game['kind'], value: '' })}>
          <option value="program">{t('Local executable', 'Executabil local')}</option>
          <option value="steam">Steam</option>
        </select>
      </label>
      {game.kind === 'steam' ? <label>Steam App ID<input required inputMode="numeric" pattern="[1-9][0-9]*" value={game.value}
        onChange={e => change({ ...game, value: e.target.value })}/></label> :
        <button type="button" className="secondary" title={game.value} onClick={() => pick(path =>
          change({ ...game, value: path, process: basename(path) }))}><Icon name="folder"/>{basename(game.value) || choose}</button>}
      <label>{t('Watch process', 'Proces urmărit')}<input required value={game.process} placeholder="game.exe"
        onChange={e => change({ ...game, process: e.target.value })}/></label>
    </div>
    <small>{t('Use the game process, even when a launcher starts it. Settings revert on exit or after 2 minutes if the game never appears.',
      'Introdu procesul jocului, chiar dacă folosești un launcher. Setările revin la închidere sau după 2 minute dacă jocul nu apare.')}</small>
  </div>;
}

function LaunchList({ list, change, pick }: { list: Open[]; change: (list: Open[]) => void; pick: Pick }) {
  return <div className="auto-condition">
    {list.map((item, index) => <div className="row nx-wrap auto-open" key={index}>
      {item.kind === 'url' ? <input required placeholder="https://" aria-label={t('Website', 'Site web')} value={item.value}
        onChange={e => change(list.map((row, i) => index === i ? { ...item, value: e.target.value } : row))}/> :
        <strong title={item.value}>{item.kind === 'program' ? basename(item.value) : actionNames[item.value]}</strong>}
      <div className="actions">
        <ToolButton icon="up" label={t('Move earlier', 'Mută mai sus')} disabled={!index} onClick={() => change(reorder(list, index, -1))}/>
        <ToolButton icon="down" label={t('Move later', 'Mută mai jos')} disabled={index === list.length - 1} onClick={() => change(reorder(list, index, 1))}/>
        <ToolButton icon="close" label={remove} onClick={() => change(list.filter((_, i) => i !== index))}/>
      </div>
    </div>)}
    <div className="actions">
      <button type="button" className="secondary" onClick={() => pick(path => change([...list, { kind: 'program', value: path }]))}>
        <Icon name="folder" />{choose}
      </button>
      <button type="button" className="secondary" onClick={() => change([...list, { kind: 'url', value: '' }])}>
        <Icon name="globe" />{t('Website', 'Site web')}
      </button>
      <select aria-label={t('Other action', 'Altă acțiune')} value=""
        onChange={e => change([...list, { kind: 'action', value: e.target.value as Action }])}>
        <option disabled value="">{t('More actions…', 'Alte acțiuni…')}</option>
        {actions.map(key => <option value={key} key={key}>{actionNames[key]}</option>)}
      </select>
    </div>
  </div>;
}

function SystemActions({ changes, change, plans, options }: {
  changes: Changes; change: (patch: Changes) => void; plans: Plan[]; options: Options;
}) {
  const sliders = [['volume', volume + ' (%)'], ['minutes', 'Focus (min)'], ['brightness', brightness + ' (%)'], ['warm', warmth + ' (%)']] as const;
  const mutes = [['muted', t('Output audio', 'Ieșire audio')], ['mic', t('Microphone', 'Microfon')]] as const;
  return <>
    <div className="auto-fields">
      <label>{t('Power plan', 'Plan de alimentare')}
        <select value={changes.power ?? ''} onChange={e => change({ power: e.target.value || undefined })}>
          <option value="">{plans.length ? unchanged : unavailable}</option>
          {changes.power && !plans.some(plan => plan.id === changes.power) &&
            <option disabled value={changes.power}>{unavailable}</option>}
          {plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
        </select>
      </label>
      <ModeField options={options} mode={changes.mode} change={mode => change({ mode })} optional/>
      {sliders.map(([key, label]) => {
        const supported = key === 'volume' || key === 'minutes' || options[key] !== null;
        return <label key={key}>{label}
          <input type="number" min={key === 'minutes' ? 1 : 0} max={key === 'minutes' ? 1440 : 100}
            value={changes[key] ?? ''} placeholder={supported ? unchanged : unavailable} disabled={!supported && changes[key] === undefined}
            onChange={e => change({ [key]: e.target.value === '' ? undefined : Number(e.target.value) })}/>
        </label>;
      })}
      {mutes.map(([key, label]) => <label key={key}>{label}
        <select value={String(changes[key] ?? '')} onChange={e => change({ [key]: e.target.value === '' ? undefined : e.target.value === 'true' })}>
          <option value="">{unchanged}</option>
          <option value="true">{t('Mute', 'Oprește')}</option>
          <option value="false">{t('Unmute', 'Activează')}</option>
        </select>
      </label>)}
    </div>
    <label className="nx-check"><input type="checkbox" disabled={!options.quiet && !changes.quiet} checked={!!changes.quiet}
      onChange={e => change({ quiet: e.target.checked || undefined })} />
      {quiet} · {options.quiet ? t('Uses your Do Not Disturb preferences', 'Folosește preferințele Nu deranjați') : unavailable}
    </label>
    {changes.mode && <small>{t('Test a new resolution in PC Controls first. Stretching depends on your GPU scaling settings.',
      'Testează o rezoluție nouă în Control PC. Întinderea imaginii depinde de scalarea plăcii video.')}</small>}
  </>;
}

function Editor({ initial, close, automation, options, plans }: {
  initial: Scene; close: () => void; automation: Automation; options: Options; plans: Plan[];
}) {
  const [scene, set] = useState(initial);
  const change = (patch: Partial<Scene>) => set(current => ({ ...current, ...patch }));
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const pick: Pick = async picked => {
    setPicking(true);
    setError('');
    try {
      const path = await invoke<string | null>('choose_program', { english: language === 'en' });
      if (path) picked(path);
    } catch (error) { setError(explain(error)); }
    finally { setPicking(false); }
  };
  const exists = automation.scenes.some(item => item.id === scene.id);
  const valid = validScene(scene);
  return <form className="nx-stack auto-edit" onSubmit={e => {
    e.preventDefault();
    if (!valid || picking) return;
    automation.update({ ...scene, name: scene.name.trim() });
    close();
  }}>
    <div className="row nx-wrap">
      <button type="button" className="secondary" disabled={picking} onClick={close}><Icon name="back"/>{t('Cancel', 'Anulează')}</button>
      <div className="actions">
        {exists && <Remove label={initial.name} onRemove={() => { automation.update(scene, true); close(); }} />}
        <button type="submit" className="primary" disabled={!valid || picking}>{t('Save scene', 'Salvează scena')}</button>
      </div>
    </div>
    <label>{t('Scene name', 'Nume scenă')}<input autoFocus={!scene.name} required maxLength={80} value={scene.name} onChange={e => change({ name: e.target.value })}/></label>
    <div className="auto-columns">
      <section className="nx-panel nx-stack">
        <h2><Icon name="workflow"/>{t('If', 'Dacă')}</h2>
        <Conditions scene={scene} change={change}/>
        <small>{t('Runs once per match, including when NEXUS starts. Keep the app open or in the tray.',
          'Pornește o dată la fiecare potrivire, inclusiv la deschiderea NEXUS. Lasă aplicația deschisă sau în zona de notificări.')}</small>
      </section>
      <section className="nx-panel nx-stack">
        <h2><Icon name="play"/>{t('Then', 'Atunci')}</h2>
        <SystemActions changes={scene.changes} change={patch => change({ changes: { ...scene.changes, ...patch } })} options={options} plans={plans}/>
        <h3>{t('Apps, websites & media', 'Aplicații, site-uri și redare')}</h3>
        <LaunchList list={scene.open} change={open => change({ open })} pick={pick}/>
        <label className="nx-check">
          <input type="checkbox" checked={!!scene.game} onChange={e => change({ game: e.target.checked ?
            { kind: 'program', value: '', process: '' } : undefined })}/>
          {t('Launch a game and restore settings on exit', 'Pornește un joc și restabilește setările la ieșire')}
        </label>
        {scene.game && <Launcher game={scene.game} change={game => change({ game })} pick={pick}/>}
        {error && <p role="alert">{error}</p>}
      </section>
    </div>
    <div className="row nx-wrap">
      <p>{valid ? describe(scene, plans) : t('Enter a name, complete each condition and choose at least one valid action.',
        'Introdu un nume, completează fiecare condiție și alege cel puțin o acțiune validă.')}</p>
      <button className="primary" disabled={!valid || picking}>{t('Save scene', 'Salvează scena')}</button>
    </div>
  </form>;
}

function templates(plans: Plan[], options: Options) {
  const named = (key: string) => plans.find(p => p.id.toLowerCase().includes(key))?.id;
  const hz60 = options.modes.find(mode => mode.width === options.current?.width && mode.height === options.current?.height && mode.hz === 60);
  // Resolve only installed Windows schemes and display modes. Templates open editable drafts.
  return [
    { ...blankScene(), name: t('Coding / Study', 'Programare / Studiu'), changes: { minutes: 50, volume: 25, power: named('381b4222') } },
    { ...blankScene(), name: t('Chill / Night', 'Relaxare / Seară'), changes: {
      volume: 30, brightness: options.brightness === null ? undefined : 25, warm: options.warm === null ? undefined : 60,
    }, open: [{ kind: 'url', value: 'https://www.youtube.com/' }] },
    { ...blankScene(), name: t('Battery saver', 'Economisire baterie'), restore: true,
      conditions: [initialCondition('below')], changes: { power: named('a1841308'), mode: hz60 } },
    { ...blankScene(), name: t('Game launcher', 'Lansator joc'), game: { kind: 'program', value: '', process: '' },
      changes: { power: plans.find(p => /turbo/i.test(p.name))?.id ?? named('8c5e7fda'), quiet: options.quiet || undefined } },
  ] satisfies Scene[];
}

export function Modes({ automation }: { automation: Automation }) {
  const { scenes, notify, busy, current, events } = automation;
  const { options, plans } = useOptions(notify);
  const [edit, setEdit] = useState<Scene | null>(null);
  const active = scenes.find(item => item.id === current?.id);
  function editor(item: Scene | null) {
    setEdit(item);
    window.scrollTo(0, 0);
  }
  if (edit && options) return <Editor initial={edit} close={() => editor(null)} automation={automation} options={options} plans={plans}/>;
  return <div className="nx-stack">
    <section className="nx-panel nx-stack auto-start">
      <div className="row nx-wrap">
        <div>
          <h2>{t('Scenes & triggers', 'Scene și declanșatoare')}</h2>
          <p>{t('Launch on demand or react to a process, time, day or power condition.',
            'Pornește manual sau automat în funcție de proces, oră, zi sau alimentare.')}</p>
        </div>
        <button className="primary" disabled={!options} onClick={() => editor(blankScene())}>
          <Icon name="add"/>{t('New scene', 'Scenă nouă')}
        </button>
      </div>
      {!options ? <p role="status">{t('Reading device capabilities…', 'Citesc funcțiile disponibile…')}</p> :
        <div className="actions auto-templates">
          <small>{t('Start from', 'Pornește de la')}</small>
          {templates(plans, options).map(item => <button className="secondary" key={item.name} onClick={() => editor(item)}>{item.name}</button>)}
        </div>}
    </section>
    {current && <section className="nx-panel row nx-wrap auto-active" role="status">
      <div>
        <h2>{active?.name ?? t('Previous session', 'Sesiunea anterioară')}</h2>
        <p>{current.failed ? explain('rollback') : current.watch ? t('Watching ', 'Urmăresc ') + current.watch :
          current.temporary ? t('Restores when conditions stop matching.', 'Setările se restabilesc când condițiile nu se mai aplică.') :
          t('Undo settings only. Open apps stay open.', 'Revino la setările anterioare. Aplicațiile rămân deschise.')}</p>
      </div>
      <button className="secondary" disabled={busy} onClick={automation.restore}><Icon name="history"/>{t('Restore', 'Restabilește')}</button>
    </section>}
    {!scenes.length && <p className="nx-empty">{t('Choose a starting point above or create your first scene from scratch.',
      'Alege un exemplu de mai sus sau creează prima scenă de la zero.')}</p>}
    {scenes.map(scene => {
      const isActive = current?.id === scene.id && current.temporary;
      return <section key={scene.id} className="nx-panel auto-scene">
        <div className="row nx-wrap">
          <h2><Icon name={scene.game ? 'game' : scene.conditions.length ? 'workflow' : 'play'} />{scene.name}</h2>
          <div className="actions">
            {scene.conditions.length > 0 && <label className="nx-check">
              <input type="checkbox" checked={scene.enabled} disabled={busy || isActive}
                onChange={e => automation.update({ ...scene, enabled: e.target.checked })}/>
              {t('Auto', 'Automat')}
            </label>}
            <ToolButton icon="copy" label={t('Duplicate', 'Duplică') + ' ' + scene.name} disabled={!options}
              onClick={() => editor({ ...scene, id: crypto.randomUUID(), enabled: false, name: (scene.name + ' (2)').slice(0,80) })}/>
            <ToolButton icon="edit" label={t('Edit', 'Editează') + ' ' + scene.name} disabled={!options || busy || isActive} onClick={() => editor(scene)}/>
            <button className="secondary" disabled={busy || current?.temporary || current?.failed || !validScene(scene)} onClick={() => automation.run(scene.id)}>
              <Icon name="play" size={15}/>{t('Run', 'Pornește')}
            </button>
          </div>
        </div>
        {scene.conditions.length > 0 && <p>
          <b>{t('If', 'Dacă')}</b>{scene.conditions.map(conditionText).join(scene.any ? t(' or ', ' sau ') : t(' and ', ' și '))}
        </p>}
        <p><b>{t('Then', 'Atunci')}</b>{describe(scene, plans) || t('Edit to replace retired Settings shortcuts.', 'Editează pentru a înlocui scurtăturile vechi către Setări.')}</p>
      </section>;
    })}
    {!!events.length && <section className="nx-panel auto-log">
      <h2>{t('Recent activity', 'Activitate recentă')}</h2>
      {events.map((event, i) => <p key={i} className={event.failed ? 'auto-issue' : ''}>
        <time>{event.at.toLocaleTimeString(locale)}</time>{event.message}
      </p>)}
    </section>}
  </div>;
}
