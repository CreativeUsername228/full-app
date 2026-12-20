import { webUrl, type Focus } from './model';

export type Plan = { id: string; name: string; active: boolean };
export type Mode = { width: number; height: number; hz: number };
export type Options = {
  current: Mode | null; modes: Mode[]; brightness: number | null; panel: boolean; warm: number | null; quiet: boolean;
};
export type Signals = { running: string[] | null; plugged: boolean | null; battery: number | null };
export type Condition =
  | { kind: 'running' | 'stopped'; value: string }
  | { kind: 'below' | 'above'; value: number }
  | { kind: 'plugged' | 'battery' }
  | { kind: 'hours'; start: string; end: string }
  | { kind: 'days'; days: number[] };

export const actions = ['downloads', 'documents', 'desktop', 'calculator', 'notepad', 'snipping', 'taskmanager', 'info', 'play', 'next', 'previous'] as const;
export type Action = typeof actions[number];
export type Open = { kind: 'program'; value: string } | { kind: 'url'; value: string } | { kind: 'action'; value: Action };
export type Game = { kind: 'program' | 'steam'; value: string; process: string };
export type Changes = {
  mode?: Mode; brightness?: number; warm?: number; volume?: number; minutes?: number;
  muted?: boolean; mic?: boolean; power?: string; quiet?: boolean;
};
export type Scene = {
  id: string; name: string; enabled: boolean; any: boolean; restore: boolean;
  conditions: Condition[]; changes: Changes; open: Open[]; game?: Game;
};
export type Status = {
  id: string; owner: string; timer: Focus | null; game: boolean; ticket: number; watch: string | null; temporary: boolean; failed: boolean;
};

export function blankScene(): Scene {
  return { id: crypto.randomUUID(), name: '', enabled: true, any: false, restore: false,
    conditions: [], open: [], changes: {} };
}

export const modeName = (mode: Mode) => [mode.width, mode.height].join(' × ') + ' · ' + mode.hz + ' Hz';
export const basename = (path: string) => path.split(/[\\/]/).at(-1) ?? '';
const isProcess = (name: string) => typeof name === 'string' && /^[^\\/:*?"<>|\x00-\x1f]{1,251}\.exe$/i.test(name);
const time = (value: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const percent = (value: number) => Number.isInteger(value) && value >= 0 && value <= 100;

export function validCondition(row: Condition): boolean {
  switch (row.kind) {
    case 'running': case 'stopped': return isProcess(row.value);
    case 'below': case 'above': return percent(row.value) && (row.kind === 'below' ? row.value > 0 : row.value < 100);
    case 'battery': case 'plugged': return true;
    case 'hours': return time(row.start) && time(row.end) && row.start !== row.end;
    case 'days': return Array.isArray(row.days) && row.days.length > 0 && row.days.every(n => Number.isInteger(n) && n >= 0 && n <= 6);
    default: return false;
  }
}

function validOpen(row: Open): boolean {
  if (typeof row.value !== 'string') return false;
  switch (row.kind) {
    case 'action': return actions.includes(row.value);
    case 'url': return !!webUrl(row.value);
    case 'program': return /^[A-Z]:\\/i.test(row.value) && isProcess(basename(row.value));
    default: return false;
  }
}

export function validScene(scene: Scene, allowEmpty = false) {
  const { changes, game, open, conditions } = scene;
  if (typeof scene.id !== 'string' || !scene.id || typeof scene.name !== 'string' || !scene.name.trim() ||
      ![scene.any, scene.enabled, scene.restore].every(value => typeof value === 'boolean') ||
      !Array.isArray(conditions) || !conditions.every(validCondition) ||
      !Array.isArray(open) || open.length > 48 || !open.every(validOpen) ||
      !changes || typeof changes !== 'object' || Array.isArray(changes)) return false;
  if (game && (!isProcess(game.process) || typeof game.value !== 'string' ||
      !(game.kind === 'steam' ? /^[1-9]\d{0,9}$/.test(game.value) && +game.value <= 4294967295 :
        game.kind === 'program' && validOpen({ kind: 'program', value: game.value })))) return false;
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    switch (key) {
      case 'brightness': case 'warm': case 'volume': if (typeof value !== 'number' || !percent(value)) return false; break;
      case 'minutes': if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1440) return false; break;
      case 'mode': if (!value || typeof value !== 'object' ||
          ![value.width, value.height, value.hz].every(n => Number.isInteger(n) && n > 0)) return false; break;
      case 'mic': case 'muted': case 'quiet': if (typeof value !== 'boolean') return false; break;
      case 'power': if (typeof value !== 'string' || !value) return false; break;
      default: return false;
    }
  }
  return allowEmpty || !!game || open.length > 0 || Object.values(changes).some(value => value !== undefined);
}

// Preserve user-created modes and useful legacy actions, dropping only old Settings deep links.
export function parseScenes(raw: unknown): Scene[] {
  if (!Array.isArray(raw)) throw new Error('scenes');
  const seen = new Set<string>();
  return raw.map(item => {
    if (!item || seen.has(item.id)) throw new Error('scene');
    seen.add(item.id);
    const scene: Scene = Array.isArray(item.actions) ? {
      id: item.id, name: item.name, enabled: false, any: false, restore: false, conditions: [],
      changes: { volume: item.volume ?? undefined, minutes: item.minutes || undefined, power: item.power?.id },
      open: item.actions.filter((key: Action) => actions.includes(key)).map((value: Action) => ({ kind: 'action', value })),
    } : item;
    if (!validScene(scene, true)) throw new Error('scene');
    return scene;
  });
}

export function processNames(scenes: Scene[]) {
  return [...new Set(scenes.flatMap(scene => scene.conditions.flatMap(row =>
    row.kind === 'running' || row.kind === 'stopped' ? [row.value.toLowerCase()] : [])))];
}

// Missing battery data or a failed process snapshot is unknown, not a falling edge.
export function matches(scene: Scene, signals: Signals, now: Date): boolean | null {
  const clock = [now.getHours(), now.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
  const tests = scene.conditions.map(row => {
    switch (row.kind) {
      case 'running': case 'stopped':
        return signals.running === null ? null : signals.running.includes(row.value.toLowerCase()) === (row.kind === 'running');
      case 'below': return signals.battery === null ? null : signals.battery < row.value;
      case 'above': return signals.battery === null ? null : signals.battery > row.value;
      case 'battery': case 'plugged': return signals.plugged === null ? null : signals.plugged === (row.kind === 'plugged');
      case 'days': return row.days.includes(now.getDay());
      case 'hours': return row.start < row.end ? clock >= row.start && clock < row.end : clock >= row.start || clock < row.end;
    }
  });
  if (!tests.length) return false;
  if (tests.includes(scene.any)) return scene.any;
  return tests.includes(null) ? null : !scene.any;
}

export function edges(scenes: Scene[], signals: Signals, now: Date, previous: Map<string, boolean>) {
  const start: Scene[] = [], stop: Scene[] = [];
  for (const scene of scenes) {
    if (!scene.enabled || !scene.conditions.length) continue;
    const active = matches(scene, signals, now);
    if (active === null) continue;
    if (active && !previous.get(scene.id)) start.push(scene);
    if (!active) stop.push(scene);
    previous.set(scene.id, active);
  }
  return { start, stop };
}

// A renderer reload loses in-memory edges. Reconcile against the native session on every sample,
// including startup, account switches and an empty rule list. Games have their own native watcher.
export function shouldRestore(status: Status | null, owner: string, rules: Scene[], stopped: Scene[]) {
  if (!status?.temporary || status.failed || status.game) return false;
  return status.owner !== owner ||
    !rules.some(rule => rule.id === status.id && rule.enabled && rule.restore && rule.conditions.length) ||
    stopped.some(rule => rule.id === status.id);
}

export function buildRequest(scene: Scene, automatic: boolean) {
  const { id, changes, open, game, conditions } = scene;
  const temporary = !!game || (automatic && scene.restore);
  const process = temporary && conditions.length === 1 && conditions[0].kind === 'running' ? conditions[0].value : null;
  const watch = game?.process ?? process;
  return {
    id, watch, temporary, changes,
    game: game && { kind: game.kind, value: game.kind === 'steam' ? Number(game.value) : game.value },
    open: open.map(row => row.kind === 'url' ? { ...row, value: webUrl(row.value) } : row),
  };
}
