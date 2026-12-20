import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { t } from './i18n';
import { resetTimer, toggleTimer, type Focus, type Notify } from './model';
import { buildRequest, edges, parseScenes, processNames, shouldRestore, validScene, type Scene, type Signals, type Status } from './rules';
import { useStored } from './storage';

const errors: Record<string, string> = {
  program: t('Select the app again if it was updated, moved or blocked.', 'Selectează din nou aplicația dacă a fost actualizată, mutată sau blocată.'),
  steam: t('Steam could not launch this game.', 'Steam nu a putut porni jocul.'),
  picker: t('Could not select that executable.', 'Nu am putut selecta acel executabil.'),
  process: t('Could not detect the process.', 'Procesul nu a fost detectat.'),
  audio: t('Audio output unavailable.', 'Ieșirea audio nu e disponibilă.'),
  mic: t('Microphone unavailable.', 'Microfonul nu este disponibil.'),
  focus: t('Windows declined the Focus session.', 'Windows a refuzat sesiunea de concentrare.'),
  power: t('Could not activate this power plan.', 'Nu am putut activa acest plan de alimentare.'),
  url: t('Could not open this website.', 'Nu am putut deschide acest site.'),
  brightness: t('This monitor did not accept the brightness change.', 'Monitorul nu a acceptat schimbarea luminozității.'),
  gamma: t('The display driver rejected the warm filter.', 'Driverul video a refuzat filtrul cald.'),
  display: t('This display mode is unavailable.', 'Modul de afișare nu este disponibil.'),
  busy: t('Restore the temporary scene or finish the display preview first.', 'Restabilește scena temporară sau încheie testarea ecranului.'),
  expired: t('This change already ended.', 'Modificarea s-a încheiat deja.'),
  rollback: t('Some settings could not be restored. Retry in Automations.', 'Unele setări nu s-au restabilit. Reîncearcă în Automatizări.'),
};
export function explain(error: unknown) {
  return errors[String(error)] ?? t('Windows could not complete the action.', 'Windows nu a putut finaliza acțiunea.');
}

type Props = { desktop: boolean; namespace: string; notify: Notify; timer: Focus; setTimer: (value: Focus) => void };
type Event = { at: Date; message: string; failed: boolean };

export function useAutomations({ desktop, namespace, notify, timer, setTimer }: Props) {
  const [scenes, save] = useStored<Scene[]>(namespace + 'modes', [], notify, parseScenes);
  const [current, setCurrent] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<Event[]>([]);
  const lock = useRef(false);
  const active = useRef<Status | null>(null);
  const matched = useRef(new Map<string, boolean>());

  function report(message: string, failed = false) {
    setEvents(list => [{ at: new Date(), message, failed }, ...list].slice(0, 10));
    notify(message, failed);
  }
  function update(scene: Scene, remove = false) {
    matched.current.delete(scene.id);
    save(list => remove ? list.filter(item => item.id !== scene.id) :
      list.some(item => item.id === scene.id) ? list.map(item => item.id === scene.id ? scene : item) : [scene, ...list]);
  }
  function sync(status: Status | null) {
    const previous = active.current;
    if (previous?.ticket === status?.ticket && previous?.failed === status?.failed) return;
    active.current = status;
    setCurrent(status);
    if (status?.failed) report(explain('rollback'), true);
    if (previous && (status === null || status.ticket < previous.ticket)) {
      if (previous.timer) {
        if (previous.owner === namespace) setTimer(previous.timer);
        else if (/^nexus:v1:(?:local|[a-f0-9-]{36}):$/i.test(previous.owner)) {
          try { localStorage.setItem(previous.owner + 'timer', JSON.stringify(previous.timer)); }
          catch { return report(t('Could not restore the previous timer.', 'Nu am putut restabili cronometrul anterior.'), true); }
        }
      }
      report(t('Restored previous settings.', 'Setările anterioare au fost restabilite.'));
    }
  }
  async function run(id: string, automatic = false) {
    const scene = scenes.find(item => item.id === id);
    if (!scene || !desktop || lock.current) return;
    if (!validScene(scene)) return report(t('Add an action first.', 'Adaugă o acțiune.'), true);
    lock.current = true;
    setBusy(true);
    try {
      const request = { ...buildRequest(scene, automatic), owner: namespace, timer: scene.changes.minutes ? timer : null };
      const status = await invoke<Status>('run_scene', { request });
      sync(status);
      if (scene.changes.minutes) {
        setTimer(toggleTimer(resetTimer(scene.changes.minutes), Date.now()));
      }
      report((automatic ? t('Triggered', 'Pornire automată') : t('Started', 'Pornire')) + ' · ' + scene.name);
      window.dispatchEvent(new Event('nexus-scene'));
    } catch (error) {
      report(scene.name + ' · ' + explain(error), true);
      if (error === 'rollback') sync(await invoke<Status | null>('scene_status').catch(() => active.current));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function restore() {
    if (!active.current || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await invoke('restore_scene', { ticket: active.current.ticket });
      sync(await invoke<Status | null>('scene_status'));
      window.dispatchEvent(new Event('nexus-scene'));
    } catch (error) {
      report(explain(error), true);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const tick = useEffectEvent(async (rules: Scene[], names: string[], live: () => boolean) => {
    const status = await invoke<Status | null>('scene_status');
    if (!live() || lock.current) return;
    sync(status);
    if (shouldRestore(status, namespace, rules, [])) await restore();
    if (!rules.length) return;
    const signals = await invoke<Signals>('automation_signals', { names });
    if (!live() || lock.current) return;
    const { start, stop } = edges(rules, signals, new Date(), matched.current);
    if (shouldRestore(active.current, namespace, rules, stop)) await restore();
    for (const scene of start) {
      if (!live() || lock.current) break;
      // A manual game launch can itself satisfy the process trigger.
      if (active.current?.temporary && active.current.id === scene.id) continue;
      await run(scene.id, true);
    }
  });

  const timerRunning = !!timer.end;
  useEffect(() => {
    if (!desktop) return;
    const rules = scenes.filter(scene => scene.enabled && scene.conditions.length);
    const names = processNames(rules);
    let live = true, pending = false, failed = false;
    async function poll() {
      if (pending || lock.current) return;
      pending = true;
      try {
        await tick(rules, names, () => live);
        failed = false;
      } catch {
        if (live && !failed) notify(t('Automation monitoring interrupted. Retrying…', 'Monitorizarea automatizărilor s-a întrerupt. Reîncerc…'), true);
        failed = true;
      } finally { pending = false; }
    }
    void poll();
    let unlisten: (() => void) | undefined, fallback: number | undefined;
    if (rules.length || current?.temporary || timerRunning) {
      const heartbeat = () => {
        if (!live) return;
        if (timerRunning) window.dispatchEvent(new Event('nexus-heartbeat'));
        if (rules.length || current?.temporary) void poll();
      };
      listen('nexus-heartbeat', heartbeat).then(stop => {
        if (!live) return stop();
        unlisten = stop;
        return invoke<void>('automation_heartbeat', { enabled: true });
      }).catch(() => {
        if (live) fallback = window.setInterval(heartbeat, 3000);
      });
    }
    return () => {
      live = false;
      if (unlisten) {
        unlisten();
        void invoke('automation_heartbeat', { enabled: false }).catch(() => {});
      }
      window.clearInterval(fallback);
    };
  }, [desktop, scenes, current?.temporary, timerRunning, notify]);
  return { scenes, run, restore, current, busy, update, notify, events };
}
