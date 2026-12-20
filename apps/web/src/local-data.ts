import type { Calibration, Profile } from './lib';

export type Snapshot = { id: string; savedAt: string; profile: Profile };
const key = (userId: string, name: string) => `gear-vault:${userId}:${name}`;

export function readLocal<T>(userId: string, name: string, fallback: T): T {
  try {
    const stored = localStorage.getItem(key(userId, name));
    return stored ? JSON.parse(stored) as T : fallback;
  } catch { return fallback; }
}

export function writeCalibration(userId: string, profileId: string, value: Calibration): void {
  const entries = readLocal<Record<string, Calibration>>(userId, 'calibrations', {});
  localStorage.setItem(key(userId, 'calibrations'), JSON.stringify({ ...entries, [profileId]: value }));
}

export function saveSnapshot(userId: string, profile: Profile): Snapshot[] {
  const snapshots = readLocal<Snapshot[]>(userId, 'versions', []);
  const next = [{ id: crypto.randomUUID(), savedAt: new Date().toISOString(), profile }, ...snapshots];
  localStorage.setItem(key(userId, 'versions'), JSON.stringify(next));
  return next;
}
