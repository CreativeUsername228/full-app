import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { User } from '@supabase/supabase-js';
import { Icon, Modal, type IconName } from '../ui';
import { supabase } from '../lib';
import { Agenda, Calendar, Favorites, Notes, Timer, ToolButton } from './personal';
import { Health, Modes, PowerPlans, Shortcuts, useComputer } from './desktop';
import {
  displayDate, duration, emptyPersonal, inAgenda, layout, localDay, parseDay, remaining, reorder,
  resetTimer, titleCase, two, widgets, type Page, type Tile, type Widget,
} from './model';
import { useStored } from './storage';
import { Transfer } from './transfer';
import { parsePersonal } from './backup';
import horizon from './horizon.webp';

const Files = lazy(() => import('./files').then(module => ({ default: module.Files })));
const Tools = lazy(() => import('./tools').then(module => ({ default: module.Tools })));
const desktop = isTauri();

const pages: Record<Page, [string, IconName]> = {
  home: ['Panou principal', 'grid'], tasks: ['Sarcini', 'tasks'], notes: ['Notițe', 'note'],
  calendar: ['Calendar', 'calendar'], favorites: ['Favorite', 'star'], tools: ['Unelte', 'code'],
  computer: ['Control PC', 'screen'], files: ['Organizator fișiere', 'folder'], modes: ['Automatizări', 'workflow'],
  settings: ['Setări', 'settings'],
};
const widgetInfo: Record<Widget, [IconName, Page?]> = {
  tasks: ['tasks', 'tasks'], notes: ['note','notes'], calendar: ['calendar','calendar'], focus: ['timer'],
  favorites: ['star','favorites'], computer: ['cpu','computer'], actions: ['grid','computer'],
};
const desktopPages: Page[] = ['computer','files','modes'];
const personalPages: Page[] = ['tasks','calendar','notes','favorites'];
const mobilePages: Page[] = ['home','tasks','notes',desktop ? 'files' : 'calendar'];

function Panel({ icon, title, go, children, wide }: {
  icon: IconName; title: string; go?: () => void; children: ReactNode; wide?: boolean;
}) {
  return <section className={'nx-panel' + (wide ? ' nx-wide' : '')}>
    <div className="row nx-panel-head">
      <h2><Icon name={icon} size={19} />{title}</h2>
      {go && <ToolButton label={'Deschide ' + title} icon="chevron" onClick={go} />}
    </div>
    {children}
  </section>;
}

function Customize({ tiles, save, close }: { tiles: Tile[]; save: (tiles: Tile[]) => void; close: () => void }) {
  const [list, setList] = useState(tiles);
  function change(key: Widget, prop: 'hidden' | 'wide') {
    setList(list.map(item => item.key === key ? { ...item, [prop]: !item[prop] } : item));
  }
  return <Modal title="Personalizează panoul" onClose={close}>
    <p>Alege ce apare, ordinea și lățimea pe ecrane mari.</p>
    <ul className="nx-config">{list.map((item, index) => <li className="row" key={item.key}>
      <label className="nx-check"><input type="checkbox" checked={!item.hidden} onChange={() => change(item.key, 'hidden')}/>{widgets[item.key]}</label>
      <div className="actions">
        <button aria-pressed={item.wide} onClick={() => change(item.key,'wide')} disabled={item.hidden}
          aria-label={(item.wide ? 'Întreg' : '½') + ' · lățime ' + widgets[item.key]}>{item.wide ? 'Întreg' : '½'}</button>
        <ToolButton icon="up" label={'Ridică ' + widgets[item.key]} disabled={index === 0} onClick={() => setList(reorder(list, index, -1))} />
        <ToolButton icon="down" label={'Coboară ' + widgets[item.key]} disabled={index === list.length - 1} onClick={() => setList(reorder(list, index, 1))} />
      </div>
    </li>)}</ul>
    <div className="row">
      <button onClick={() => setList(layout(desktop))}>Resetează</button>
      <button className="primary" disabled={list.every(tile => tile.hidden)} onClick={() => { save(list); close(); }}>Aplică</button>
    </div>
  </Modal>;
}

function ClockBanner({ now, count }: { now: Date; count: number }) {
  return <div className="nx-clock">
    <img src={horizon} alt="" width="2172" height="724" fetchPriority="high" />
    <div>
      <time dateTime={now.toISOString()}>{two(now.getHours())}<span>:</span>{two(now.getMinutes())}</time>
      <p>{titleCase(displayDate(now, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
    </div>
    {count > 0 && <small>{count === 1 ? '1 sarcină activă' : count + ' sarcini active'}</small>}
  </div>;
}

type Props = { user?: User; gaming: () => void; login: () => void; error: string; clear: () => void };
export function Dashboard({ user, gaming, login, error, clear }: Props) {
  const [page, setPage] = useState<Page>('home');
  const [customize, showCustomize] = useState(false);
  const [timerOpen, showTimer] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState<{ message: string; error: boolean } | null>(null);
  const notify = useCallback((message: string, error = false) => setToast({ message, error }), []);
  useEffect(() => {
    if (!toast || toast.error) return;
    const handle = window.setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(handle);
  }, [toast]);

  const namespace = 'nexus:v1:' + (user?.id ?? 'local') + ':';
  const [data, setData] = useStored(namespace + 'personal', emptyPersonal, notify, parsePersonal);
  const [tiles, saveTiles] = useStored(namespace + (desktop ? 'desktop' : 'web'), layout(desktop), notify);
  const [compact, setCompact] = useStored(namespace + 'compact', false, notify);
  const [focus, setFocus] = useStored(namespace + 'timer', resetTimer(), notify);
  const [now, setNow] = useState(() => new Date());
  const [selected, setSelected] = useState(() => localDay(new Date()));
  const pc = useComputer(desktop && ['home','computer','modes'].includes(page), notify);
  const today = localDay(now);
  const active = data.tasks.filter(t => !t.done && inAgenda(t,today)).length;
  const [title] = pages[page];

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, focus.end ? 1000 : 15000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [focus.end]);
  useEffect(() => {
    if (focus.end && now.getTime() >= focus.end) {
      setFocus({ ...focus, seconds: 0, end: null });
      notify(focus.minutes === 5 ? 'Pauza s-a încheiat.' : 'Sesiunea de concentrare s-a încheiat.');
    }
  }, [focus, now, notify, setFocus]);

  function navigate(next: Page) {
    setDrawer(false);
    setPage(next);
    window.scrollTo(0,0);
  }
  function navButton(key: Page, small = false) {
    return <button key={key} aria-current={page === key ? 'page' : undefined} onClick={() => navigate(key)}>
      <Icon name={pages[key][1]} size={small ? 20 : 18} />
      {small && key === 'home' ? 'Acasă' : small && key === 'files' ? 'Fișiere' : pages[key][0]}
      {!small && key === 'tasks' && active > 0 && <small>{active}</small>}
    </button>;
  }

  async function disconnect() {
    const result = await supabase?.auth.signOut();
    if (result?.error) notify('Nu am putut deconecta contul.', true);
  }
  const nav = <nav className="nx-nav" aria-label="Navigare principală">
    <div className="nx-nav-content">
      {navButton('home')}
      <h2>Personal</h2>
      {personalPages.map(key => navButton(key))}
      {desktop && <><h2>Calculator</h2>{desktopPages.map(key => navButton(key))}</>}
      <h2>Aplicații</h2>
      {navButton('tools')}
      <button onClick={gaming}><Icon name="game" />Gaming Hub<Icon name="chevron" size={15} /></button>
    </div>
    <div className="nx-nav-footer">
      {navButton('settings')}
      <button className="nx-person" onClick={() => user ? navigate('settings') : login()}>
        <Icon name="person" size={20} />
        <span><strong>{user?.email ?? 'Spațiu local'}</strong><small>{user ? 'Cont Google' : 'Conectează-te cu Google'}</small></span>
      </button>
    </div>
  </nav>;

  function widget(key: Widget, short: boolean) {
    switch (key) {
      case 'tasks': return <Agenda items={data.tasks} today={today} short={short}
        update={tasks => setData({ ...data, tasks })} />;
      case 'calendar': return <Calendar items={data.tasks} today={today} selected={short ? today : selected}
        select={day => { setSelected(day); if (short) navigate('calendar'); }} />;
      case 'notes': return <Notes short={short} items={data.notes} update={notes => setData({ ...data, notes })} />;
      case 'favorites': return <Favorites short={short} items={data.favorites} notify={notify}
        update={favorites => setData({ ...data, favorites })} />;
      case 'focus': return <Timer focus={focus} set={setFocus} />;
      case 'computer': return <Health pc={pc} full={!short} />;
      case 'actions': return <Shortcuts pc={pc} short={short} />;
    }
  }

  function screen() {
    switch (page) {
      case 'home': return <>
        <ClockBanner now={now} count={active} />
        <div className="nx-tiles">
          {tiles.filter(tile => !tile.hidden).map(({ key, wide }) => {
            const [icon, next] = widgetInfo[key];
            return <Panel key={key} icon={icon} title={widgets[key]} wide={wide} go={next ? () => navigate(next) : undefined}>
              {widget(key, true)}
            </Panel>;
          })}
        </div>
      </>;
      case 'tasks': case 'notes': case 'favorites': return <div className="nx-panel">{widget(page, false)}</div>;
      case 'calendar': return <div className="nx-tiles">
        <section className="nx-panel">{widget('calendar', false)}</section>
        <Panel icon="tasks" title={titleCase(displayDate(parseDay(selected), { weekday: 'long', day: 'numeric', month: 'long' }))}>
          <Agenda key={selected} items={data.tasks} selected={selected} today={today} update={tasks => setData({ ...data, tasks })} />
        </Panel>
      </div>;
      case 'computer': return <div className="nx-stack">
        <Panel icon="cpu" title="Sistem și redare">{widget('computer', false)}</Panel>
        <Panel icon="sliders" title="Alimentare"><PowerPlans notify={notify} /></Panel>
        <Panel icon="grid" title="Aplicații și setări Windows">{widget('actions', false)}</Panel>
      </div>;
      case 'modes': return <Modes pc={pc} notify={notify} namespace={namespace} timer={focus} setTimer={setFocus} />;
      case 'tools': return <Tools notify={notify}/>;
      case 'files': return <Files namespace={namespace} notify={notify} />;
      case 'settings': return <div className="nx-stack">
        <section className="nx-panel nx-stack">
          <h2>Spațiu personal</h2>
          <p>{user?.email ?? 'Folosești aplicația fără cont.'} Sarcinile, notițele și favoritele se păstrează local, separat pentru fiecare cont. Profilurile de gaming se pot sincroniza după conectare.</p>
          <div className="actions">
            {user ? <button className="secondary" onClick={disconnect}><Icon name="exit" />Deconectare</button> :
              <button className="secondary" onClick={login}><Icon name="person" />Conectare cu Google</button>}
          </div>
        </section>
        <Transfer data={data} update={setData} notify={notify} />
        <section className="nx-panel nx-stack">
          <h2>Aspect</h2>
          <label className="nx-check"><input type="checkbox" checked={compact} onChange={() => setCompact(!compact)} />Spațiere compactă</label>
          <div className="actions"><button className="secondary" onClick={() => showCustomize(true)}>Personalizează panoul</button></div>
        </section>
        <section className="nx-panel nx-stack">
          <h2>{desktop ? 'NEXUS pentru Windows' : 'NEXUS pentru web'}</h2>
          <p>{desktop ? 'Poți ascunde fereastra în zona de notificări. Click stânga o readuce, iar click dreapta deschide comenzile rapide. Butonul X închide aplicația.' :
            'Aplicația Windows adaugă monitorizare PC, comenzi audio, organizare de fișiere și automatizări locale.'}</p>
        </section>
      </div>;
    }
  }

  return <div className={'nx' + (compact ? ' nx-dense' : '')}>
    <aside className="nx-sidebar">
      <div className="nx-brand"><img src="/nexus.svg" alt="" width="29" height="29" />NEXUS</div>
      {nav}
    </aside>
    {drawer && <Modal title="NEXUS" onClose={() => setDrawer(false)}>{nav}</Modal>}
    <main className="nx-main">
      <header className="nx-top row">
        <div className="actions">
          <button className="icon-btn nx-menu" aria-label="Deschide meniul" onClick={() => setDrawer(true)}><Icon name="menu" /></button>
          <h1>{title}</h1>
        </div>
        <div className="actions">
          {(focus.end || focus.seconds !== focus.minutes * 60) && <button className="nx-running" title="Cronometru" onClick={() => showTimer(true)}>
            <Icon name="timer" />{duration(remaining(focus, now.getTime()))}
          </button>}
          {page === 'home' && <button className="secondary nx-layout" aria-label="Personalizează panoul" onClick={() => showCustomize(true)}>
            <Icon name="sliders" size={16} /><span>Personalizează</span></button>}
          {desktop && <ToolButton label="Ascunde în zona de notificări" icon="tray"
            onClick={() => invoke('hide_to_tray').catch(() => notify('Nu am putut ascunde fereastra.',true))}/>}
        </div>
      </header>
      {error && <div role="alert" className="alert row">{error}<ToolButton label="Închide eroarea" icon="close" onClick={clear} /></div>}
      <Suspense fallback={<p role="status">Se încarcă…</p>}>{screen()}</Suspense>
    </main>
    <div className="nx-mobile">
      {mobilePages.map(key => navButton(key, true))}
      <button onClick={() => setDrawer(true)}><Icon name="menu" size={20} />Meniu</button>
    </div>
    {toast && <div role={toast.error ? 'alert' : 'status'} className={'nx-toast row' + (toast.error ? ' failed' : '')}>
      {toast.message}<ToolButton label="Închide mesajul" icon="close" onClick={() => setToast(null)} />
    </div>}
    {customize && <Customize tiles={tiles} save={saveTiles} close={() => showCustomize(false)} />}
    {timerOpen && <Modal title="Cronometru" onClose={() => showTimer(false)}>{widget('focus', false)}</Modal>}
  </div>;
}
