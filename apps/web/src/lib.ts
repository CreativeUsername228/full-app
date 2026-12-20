import { t } from './nexus/i18n';
import { createClient } from '@supabase/supabase-js';
import { resolveSupabaseConfig } from './supabase-config';
import { gameYaw } from './profiles';

const config = resolveSupabaseConfig({url:import.meta.env.VITE_SUPABASE_URL,anonKey:import.meta.env.VITE_SUPABASE_ANON_KEY,publishableKey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY});
export const supabaseUrl = config.ok ? config.url : null;
function createConfiguredClient(url: string, key: string) {
  return createClient(url, key, { auth: { flowType: 'pkce' } });
}
let client: ReturnType<typeof createConfiguredClient> | null = null;
let configurationError = config.ok ? '' : config.message;
if (config.ok) {
  try { client = createConfiguredClient(config.url, config.key); }
  catch { configurationError = t('Could not start the Supabase client. Check the project URL and publishable key in deployment settings.', 'Clientul Supabase nu a putut fi inițializat. Verifică URL-ul și cheia publicabilă din setările deploymentului.'); }
}
export const supabase = client;
export { configurationError };

export type Game = 'CS2' | 'Valorant' | 'Fortnite' | 'Roblox';
export type Profile = { id: string; user_id: string; name: string; game: string; mouse_model: string; dpi: number; polling_rate: number; sensitivity: number; ads_sensitivity: number; native_width: number; native_height: number; custom_width: number; custom_height: number; refresh_rate: number; scaling_mode: string; created_at?: string; updated_at?: string };
export type DriverLog = { id: string; user_id: string; note: string; tags: string[]; created_at: string };

export type Calibration = { yaw: number; scale: number; mode: 'percent' | 'multiplier' };
export function degreesPerCount(profile: Profile, calibration?: Calibration): number | null {
  const yaw = gameYaw(profile.game);
  const custom = yaw === undefined;
  const factor = custom ? calibration?.yaw : yaw;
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
