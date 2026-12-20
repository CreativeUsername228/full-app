import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined;
export const supabase = url && key ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null;

export type Game = 'CS2' | 'Valorant' | 'Fortnite' | 'Roblox';
export type Profile = { id: string; user_id: string; name: string; game: Game; mouse_model: string; dpi: number; polling_rate: number; sensitivity: number; ads_sensitivity: number; native_width: number; native_height: number; custom_width: number; custom_height: number; refresh_rate: number; scaling_mode: string; created_at?: string; updated_at?: string };
export type DriverLog = { id: string; user_id: string; note: string; tags: string[]; created_at: string };

// Fortnite and Roblox require user-supplied calibration. No game constant is assumed.
const yaw: Partial<Record<Game, number>> = { CS2: 0.022, Valorant: 0.07 };
export type Calibration = { yaw: number; scale: number; mode: 'percent' | 'multiplier' };
export function degreesPerCount(profile: Profile, calibration?: Calibration): number | null {
  const custom = profile.game === 'Fortnite' || profile.game === 'Roblox';
  const factor = custom ? calibration?.yaw : yaw[profile.game];
  const scale = custom ? calibration?.scale : 1;
  const input = custom && calibration?.mode === 'percent' ? profile.sensitivity / 100 : profile.sensitivity;
  const result = factor && factor > 0 && scale && scale > 0 && input > 0 && profile.dpi > 0 ? factor * scale * input : 0;
  return Number.isFinite(result) && result > 0 ? result : null;
}
export function cm360(profile: Profile, calibration?: Calibration): number | null {
  const degrees = degreesPerCount(profile, calibration);
  return degrees ? 360 * 2.54 / (profile.dpi * degrees) : null;
}
export function convertSensitivity(from: Profile, to: Profile, fromCalibration?: Calibration, toCalibration?: Calibration): number | null {
  const source = degreesPerCount(from, fromCalibration);
  const unit = degreesPerCount({ ...to, sensitivity: 1 }, toCalibration);
  return source && unit ? (from.dpi * source) / (to.dpi * unit) : null;
}
export function aspect(width: number, height: number): string {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return '—';
  let a = width, b = height;
  while (b) [a, b] = [b, a % b];
  return `${width / a}:${height / a}`;
}
export function cacheKey(userId: string) { return `gear-vault:${userId}:profiles`; }
