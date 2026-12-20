import { language, setLanguage, t, type Language } from './i18n';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { User } from '@supabase/supabase-js';
import { Icon, Modal, type IconName } from '../ui';
import { supabase } from '../lib';
import { Agenda, Calendar, Favorites, Notes, Timer, ToolButton } from './personal';
import { Health, PowerPlans, Shortcuts, useComputer } from './desktop';
import { useAutomations, Modes, DisplayControls } from './automations';
import { SceneContext, VaultNavigation } from './scene-context';
import { validScene } from './rules';
import { Palette, usePalette, type Command } from './palette';
import { Latency } from './latency';
import {
  displayDate, duration, emptyPersonal, inAgenda, layout, localDay, parseDay, remaining, reorder,
  resetTimer, restoreLayout, titleCase, two, widgets, type Page, type Tile, type Widget,
} from './model';
import { useStored } from './storage';
import { Transfer } from './transfer';
import { parsePersonal } from './backup';
import horizon from './horizon.webp';

const Files = lazy(() => import('./files').then(module => ({ default: module.Files })));
const Remote = lazy(() => import('./remote').then(module => ({ default: module.Remote })));
const Tools = lazy(() => import('./tools').then(module => ({ default: module.Tools })));
const desktop = isTauri();

const pages: Record<Page, [string, IconName]> = {
  home: [t("Dashboard", "Panou principal"), 'grid'], tasks: [t("Tasks", "Sarcini"), 'tasks'], notes: [t("Notes", "Notițe"), 'note'],
  calendar: ['Calendar', 'calendar'], favorites: [t("Favorites", "Favorite"), 'star'], tools: [t("Tools", "Unelte"), 'code'],
  computer: [t("PC controls", "Control PC"), 'screen'], files: [t("File organizer", "Organizator fișiere"), 'folder'], modes: [t("Automations", "Automatizări"), 'workflow'],
  settings: [t("Settings", "Setări"), 'settings'],
};
const widgetInfo: Record<Widget, [IconName, Page?]> = {
  tasks: ['tasks', 'tasks'], notes: ['note','notes'], calendar: ['calendar','calendar'], focus: ['timer'],
  favorites: ['star','favorites'], computer: ['cpu','computer'], actions: ['grid','computer'],
  latency: ['globe', 'computer'],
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
      {go && <ToolButton label={t("Open", "Deschide") + " " + title} icon="chevron" onClick={go} />}
    </div>
    {children}
  </section>;
}

function Customize({ tiles, save, close }: { tiles: Tile[]; save: (tiles: Tile[]) => void; close: () => void }) {
  const [list, setList] = useState(tiles);
  function change(key: Widget, prop: 'hidden' | 'wide') {
    setList(list.map(item => item.key === key ? { ...item, [prop]: !item[prop] } : item));
  }
  return <Modal title={t("Customize dashboard", "Personalizează panoul")} onClose={close}>
    <p>{t("Choose which widgets to show, their order and width on large screens.", "Alege ce apare, ordinea și lățimea pe ecrane mari.")}</p>
    <ul className="nx-config">{list.map((item, index) => <li className="row" key={item.key}>
      <label className="nx-check"><input type="checkbox" checked={!item.hidden} onChange={() => change(item.key, 'hidden')}/>{widgets[item.key]}</label>
      <div className="actions">
        <button aria-pressed={item.wide} onClick={() => change(item.key,'wide')} disabled={item.hidden}
          aria-label={(item.wide ? t("Full", "Întreg") : '½') + " " + t("· width", "· lățime") + " " + widgets[item.key]}>{item.wide ? t("Full", "Întreg") : '½'}</button>
        <ToolButton icon="up" label={t("Move up", "Ridică") + " " + widgets[item.key]} disabled={index === 0} onClick={() => setList(reorder(list, index, -1))} />
        <ToolButton icon="down" label={t("Move down", "Coboară") + " " + widgets[item.key]} disabled={index === list.length - 1} onClick={() => setList(reorder(list, index, 1))} />
      </div>
    </li>)}</ul>
    <div className="row">
      <button onClick={() => setList(layout(desktop))}>{t("Reset", "Resetează")}</button>
      <button className="primary" disabled={list.every(tile => tile.hidden)} onClick={() => { save(list); close(); }}>{t("Apply", "Aplică")}</button>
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
    {count > 0 && <small>{count === 1 ? t("1 active task", "1 sarcină activă") : count + " " + t("active tasks", "sarcini active")}</small>}
  </div>;
}

type Props = {
  user?: User; gaming: () => void; login: () => void; error: string; clear: () => void;
  hidden: boolean; home: () => void; children: ReactNode;
};
export function Dashboard({ user, gaming, login, error, clear, hidden, home, children }: Props) {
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
  const [tiles, saveTiles] = useStored(namespace + (desktop ? 'desktop' : 'web'), layout(desktop), notify, value => restoreLayout(value, desktop));
  const [compact, setCompact] = useStored(namespace + 'compact', false, notify);
  const [focus, setFocus] = useStored(namespace + 'timer', resetTimer(), notify);
  const [now, setNow] = useState(() => new Date());
  const [selected, setSelected] = useState(() => localDay(new Date()));
  const pc = useComputer(desktop && !hidden && ['home','computer','modes'].includes(page), notify, namespace);
  const palette = usePalette(notify);
  const automation = useAutomations({ desktop, namespace, notify, timer: focus, setTimer: setFocus });
  const canRun = !automation.busy && !automation.current?.failed && !automation.current?.temporary;
  const vaultGuard = useRef<((action: () => void) => void) | null>(null);
  const today = localDay(now);
  const active = data.tasks.filter(t => !t.done && inAgenda(t,today)).length;
  const [title] = pages[page];

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, focus.end ? 1000 : 15000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('nexus-heartbeat', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('nexus-heartbeat', tick);
    };
  }, [focus.end]);
  useEffect(() => {
    if (focus.end && now.getTime() >= focus.end) {
      setFocus({ ...focus, seconds: 0, end: null });
      notify(focus.minutes === 5 ? t("Break finished.", "Pauza s-a încheiat.") : t("Focus session finished.", "Sesiunea de concentrare s-a încheiat."));
    }
  }, [focus, now, notify, setFocus]);

  function navigate(next: Page) {
    function changePage() {
      if (hidden) home();
      setDrawer(false);
      setPage(next);
      window.scrollTo(0,0);
    }
    if (hidden && vaultGuard.current) vaultGuard.current(changePage);
    else changePage();
  }
  function openGaming() {
    setDrawer(false);
    gaming();
  }
  function commands() {
    const list: Command[] = [];
    for (const key of Object.keys(pages) as Page[]) {
      if (!desktop && desktopPages.includes(key)) continue;
      list.push({ title: pages[key][0], icon: pages[key][1], run: () => navigate(key) });
    }
    list.push({ title: 'Gaming Hub', icon: 'game', run: openGaming },
      { title: widgets.focus, icon: 'timer', run: () => showTimer(true) });
    if (desktop && canRun) for (const scene of automation.scenes.filter(item => validScene(item))) {
      list.push({ title: scene.name, detail: t('Run scene', 'Pornește scena'), icon: 'workflow', run: () => { void automation.run(scene.id); } });
    }
    for (const item of data.favorites) {
      list.push({ title: item.name, detail: new URL(item.url).hostname, icon: 'globe', run: () => {
        if (desktop) return invoke('visit', { url: item.url });
        window.open(item.url, '_blank', 'noopener,noreferrer');
      } });
    }
    return list;
  }
  function navButton(key: Page, small = false) {
    return <button key={key} aria-current={page === key ? 'page' : undefined} onClick={() => navigate(key)}>
      <Icon name={pages[key][1]} size={small ? 20 : 18} />
      {small && key === 'home' ? t("Home", "Acasă") : small && key === 'files' ? t("Files", "Fișiere") : pages[key][0]}
      {!small && key === 'tasks' && active > 0 && <small>{active}</small>}
    </button>;
  }

  async function disconnect() {
    const result = await supabase?.auth.signOut();
    if (result?.error) notify(t("Could not sign out.", "Nu am putut deconecta contul."), true);
  }
  const nav = <nav className="nx-nav" aria-label={t("Main navigation", "Navigare principală")}>
    <div className="nx-nav-content">
      {navButton('home')}
      <h2>Personal</h2>
      {personalPages.map(key => navButton(key))}
      {desktop && <><h2>{t("Computer", "Calculator")}</h2>{desktopPages.map(key => navButton(key))}</>}
      <h2>{t("Apps", "Aplicații")}</h2>
      {navButton('tools')}
      <button onClick={openGaming}><Icon name="game" />Gaming Hub<Icon name="chevron" size={15} /></button>
    </div>
    <div className="nx-nav-footer">
      {navButton('settings')}
      <button className="nx-person" onClick={() => user ? navigate('settings') : login()}>
        <Icon name="person" size={20} />
        <span><strong>{user?.email ?? t("Local workspace", "Spațiu local")}</strong><small>{user ? t("Google account", "Cont Google") : t("Sign in with Google", "Conectează-te cu Google")}</small></span>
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
      case 'latency': return <Latency notify={notify} namespace={namespace}/>;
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
        <Panel icon="cpu" title={t("System and playback", "Sistem și redare")}>{widget('computer', false)}</Panel>
        <Panel icon="sliders" title={t("Power", "Alimentare")}><PowerPlans notify={notify} /></Panel>
        <Panel icon="grid" title={t("Device controls", "Controale dispozitiv")}>{widget('actions', false)}</Panel>
        <Panel icon="screen" title={t("Display", "Ecran")}><DisplayControls notify={notify}/></Panel>
        <Panel icon="globe" title={widgets.latency}>{widget('latency', false)}</Panel>
      </div>;
      case 'modes': return <Modes automation={automation}/>;
      case 'tools': return <Tools notify={notify}/>;
      case 'files': return <Files namespace={namespace} notify={notify} />;
      case 'settings': return <div className="nx-stack">
        <section className="nx-panel nx-stack">
          <div className="row nx-wrap"><h2><Icon name="globe"/>{t('Language', 'Limbă')}</h2>
            <select aria-label={t('Language', 'Limbă')} className="nx-frequency" value={language} onChange={e => {
              try { setLanguage(e.target.value as Language); }
              catch { notify(t('Cannot save language preference.', 'Nu am putut salva limba.'), true); }
            }}>
              <option value="en">English</option><option value="ro">Română</option>
            </select>
          </div>
          <p>{t('Ctrl+K opens the command palette anywhere in NEXUS.', 'Ctrl+K deschide paleta de comenzi oriunde în NEXUS.')}</p>
          {desktop && <label className="nx-check"><input type="checkbox" checked={palette.global}
            onChange={e => palette.saveGlobal(e.target.checked)}/>
            {t('Use Alt+Space across Windows while NEXUS runs', 'Folosește Alt+Space în Windows cât timp NEXUS rulează')}</label>}
        </section>
        <section className="nx-panel nx-stack">
          <h2>{t("Personal workspace", "Spațiu personal")}</h2>
          <p>{user?.email ?? t("You are using the app without an account.", "Folosești aplicația fără cont.")} {t("Tasks, notes and favorites are saved locally for each account. Gaming profiles can sync when you sign in.", "Sarcinile, notițele și favoritele se păstrează local, separat pentru fiecare cont. Profilurile de gaming se pot sincroniza după conectare.")}</p>
          <div className="actions">
            {user ? <button className="secondary" onClick={disconnect}><Icon name="exit" />{t("Sign out", "Deconectare")}</button> :
              <button className="secondary" onClick={login}><Icon name="person" />{t("Sign in with Google", "Conectare cu Google")}</button>}
          </div>
        </section>
        {desktop && <Remote notify={notify}/>}
        <Transfer data={data} update={setData} notify={notify} />
        <section className="nx-panel nx-stack">
          <h2>{t("Appearance", "Aspect")}</h2>
          <label className="nx-check"><input type="checkbox" checked={compact} onChange={() => setCompact(!compact)} />{t("Compact spacing", "Spațiere compactă")}</label>
          <div className="actions"><button className="secondary" onClick={() => showCustomize(true)}>{t("Customize dashboard", "Personalizează panoul")}</button></div>
        </section>
        <section className="nx-panel nx-stack">
          <h2>{desktop ? t("NEXUS for Windows", "NEXUS pentru Windows") : t("NEXUS for web", "NEXUS pentru web")}</h2>
          <p>{desktop ? t("Hide NEXUS in the system tray to keep automations running. Left-click to return or right-click for quick controls. Closing the window quits the app.", "Poți ascunde fereastra în zona de notificări. Click stânga o readuce, iar click dreapta deschide comenzile rapide. Butonul X închide aplicația.") :
            t("The Windows app adds PC monitoring, audio controls, file organization and local automations.", "Aplicația Windows adaugă monitorizare PC, comenzi audio, organizare de fișiere și automatizări locale.")}</p>
        </section>
      </div>;
    }
  }

  return <>
    {hidden && <VaultNavigation.Provider value={vaultGuard}>
      <SceneContext.Provider value={desktop ? {
        scenes: automation.scenes.filter(item => validScene(item)), busy: !canRun,
        run: id => { void automation.run(id); }, openEditor: () => navigate('modes'),
      } : null}>{children}</SceneContext.Provider>
    </VaultNavigation.Provider>}
    <div className={'nx' + (compact ? ' nx-dense' : '') + (hidden ? ' nx-overlay' : '')}>
    {!hidden && <>
    <aside className="nx-sidebar">
      <div className="nx-brand"><img src="/nexus.svg" alt="" width="29" height="29" />NEXUS</div>
      {nav}
    </aside>
    {drawer && <Modal title="NEXUS" onClose={() => setDrawer(false)}>{nav}</Modal>}
    <main className="nx-main">
      <header className="nx-top row">
        <div className="actions">
          <button className="icon-btn nx-menu" aria-label={t("Open menu", "Deschide meniul")} onClick={() => setDrawer(true)}><Icon name="menu" /></button>
          <h1>{title}</h1>
        </div>
        <div className="actions">
          <button className="secondary nx-search" aria-label={t('Search commands', 'Caută comenzi')} onClick={() => palette.setOpen(true)}>
            <Icon name="search" size={16}/><span>{t('Search', 'Caută')}</span><kbd>Ctrl K</kbd>
          </button>
          {(focus.end || focus.seconds !== focus.minutes * 60) && <button className="nx-running" title={t("Timer", "Cronometru")} onClick={() => showTimer(true)}>
            <Icon name="timer" />{duration(remaining(focus, now.getTime()))}
          </button>}
          {page === 'home' && <button className="secondary nx-layout" aria-label={t("Customize dashboard", "Personalizează panoul")} onClick={() => showCustomize(true)}>
            <Icon name="sliders" size={16} /><span>{t("Customize", "Personalizează")}</span></button>}
          {desktop && <ToolButton label={t("Hide in tray", "Ascunde în zona de notificări")} icon="tray"
            onClick={() => invoke('hide_to_tray').catch(() => notify(t("Could not hide the window.", "Nu am putut ascunde fereastra."),true))}/>}
        </div>
      </header>
      {error && <div role="alert" className="alert row">{error}<ToolButton label={t("Dismiss error", "Închide eroarea")} icon="close" onClick={clear} /></div>}
      <Suspense fallback={<p role="status">{t("Loading…", "Se încarcă…")}</p>}>{screen()}</Suspense>
    </main>
    <div className="nx-mobile">
      {mobilePages.map(key => navButton(key, true))}
      <button onClick={() => setDrawer(true)}><Icon name="menu" size={20} />{t("Menu", "Meniu")}</button>
    </div>
    </>}
    {palette.open && <Palette commands={commands()} close={() => palette.setOpen(false)} notify={notify}
      saveNote={text => {
        const note = { id: crypto.randomUUID(), title: text.slice(0,120), body: text.slice(120), pinned: false, updated: Date.now() };
        setData(current => ({ ...current, notes: [note, ...current.notes] }));
        notify(t('Note saved.', 'Notiță salvată.'));
      }} />}
    {toast && <div role={toast.error ? 'alert' : 'status'} className={'nx-toast row' + (toast.error ? ' failed' : '')}>
      {toast.message}<ToolButton label={t("Dismiss message", "Închide mesajul")} icon="close" onClick={() => setToast(null)} />
    </div>}
    {customize && <Customize tiles={tiles} save={saveTiles} close={() => showCustomize(false)} />}
    {timerOpen && <Modal title={t("Timer", "Cronometru")} onClose={() => showTimer(false)}>{widget('focus', false)}</Modal>}
  </div></>;
}
