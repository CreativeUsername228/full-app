import { t } from './nexus/i18n';
import { supabase, type Profile } from './lib';

export const SHARE_TTL_MS = 24 * 60 * 60 * 1000;
const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const codePattern = /^GCV-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/;
export type ShareStatus = 'invalid' | 'expired' | 'revoked' | 'limit_reached' | 'rate_limited' | 'clone_disabled';
export type ShareCode = { id: string; code: string; allow_clone: boolean; expires_at: string; revoked_at: string | null; use_count: number; max_uses: number | null };
export type SharedProfile = Pick<Profile,'name'|'game'|'mouse_model'|'dpi'|'polling_rate'|'sensitivity'|'ads_sensitivity'|'native_width'|'native_height'|'custom_width'|'custom_height'|'refresh_rate'|'scaling_mode'>;
export type SharePreview = { payload: SharedProfile; allow_clone: boolean; expires_at: string; redemption_id: string | null };

export function normalizeShareCode(value: string): string { return value.trim().toUpperCase(); }
export function isValidShareCode(value: string): boolean { return codePattern.test(normalizeShareCode(value)); }
export function generateShareCode(random: (values: Uint8Array) => Uint8Array = values => crypto.getRandomValues(values)): string {
  let result = '';
  const limit = Math.floor(256 / alphabet.length) * alphabet.length;
  while (result.length < 8) {
    for (const value of random(new Uint8Array(16))) {
      if (value < limit) result += alphabet[value % alphabet.length];
      if (result.length === 8) break;
    }
  }
  return `GCV-${result.slice(0,4)}-${result.slice(4)}`;
}
export function remainingShareTime(expiresAt: string, now = Date.now()): number | null {
  const expiry = Date.parse(expiresAt);
  return Number.isFinite(expiry) ? Math.max(0, expiry - now) : null;
}
export function shareError(status: ShareStatus): string {
  return {
    invalid: t('The code or confirmation is invalid.', 'Codul sau confirmarea nu este validă.'),
    expired: t('This code has expired.', 'Codul a expirat.'),
    revoked: t('This code has been revoked.', 'Codul a fost revocat.'),
    limit_reached: t('This code has reached its usage limit.', 'Codul a atins limita de utilizări.'),
    rate_limited: t('Too many attempts. Wait a minute and try again.', 'Prea multe încercări. Așteaptă un minut și încearcă din nou.'),
    clone_disabled: t('This code does not allow cloning.', 'Acest cod nu permite clonarea.'),
  }[status];
}

export function parseSharedProfile(value: unknown): SharedProfile | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as Record<string,unknown>;
  const numeric = ['dpi','polling_rate','sensitivity','ads_sensitivity','native_width','native_height','custom_width','custom_height','refresh_rate'];
  const integers = ['polling_rate','native_width','native_height','custom_width','custom_height','refresh_rate'];
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 120 || typeof p.mouse_model !== 'string' || typeof p.game !== 'string' || !['CS2','Valorant','Fortnite','Roblox'].includes(p.game) || typeof p.scaling_mode !== 'string' || !['native','stretched','aspect','centered'].includes(p.scaling_mode)) return null;
  if (numeric.some(k => typeof p[k] !== 'number' || !Number.isFinite(p[k]) || (p[k] as number) <= 0) || integers.some(k => !Number.isInteger(p[k]))) return null;
  return {name:p.name,game:p.game as Profile['game'],mouse_model:p.mouse_model,dpi:p.dpi as number,polling_rate:p.polling_rate as number,sensitivity:p.sensitivity as number,ads_sensitivity:p.ads_sensitivity as number,native_width:p.native_width as number,native_height:p.native_height as number,custom_width:p.custom_width as number,custom_height:p.custom_height as number,refresh_rate:p.refresh_rate as number,scaling_mode:p.scaling_mode};
}

export async function createShare(profileId: string, allowClone: boolean): Promise<ShareCode> {
  if (!supabase) throw new Error(t('The service is not configured.', 'Serviciul nu este configurat.'));
  for (let attempt = 0; attempt < 3; attempt++) {
    const {data,error} = await supabase.rpc('create_config_share_code',{p_profile_id:profileId,p_code:generateShareCode(),p_allow_clone:allowClone,p_max_uses:null});
    if (!error) return data as ShareCode;
    if (error.code !== '23505') throw new Error(t('Could not create a code. Check your connection and the database migration.', 'Codul nu a putut fi creat. Verifică conexiunea și migrarea bazei de date.'));
  }
  throw new Error(t('Could not generate a code. Try again.', 'Codul nu a putut fi generat. Încearcă din nou.'));
}
export async function listShares(): Promise<ShareCode[]> {
  if (!supabase) throw new Error(t('The service is not configured.', 'Serviciul nu este configurat.'));
  const {data,error} = await supabase.from('config_share_codes').select('id,code,allow_clone,expires_at,revoked_at,use_count,max_uses').order('created_at',{ascending:false});
  if (error) throw new Error(t('Could not load codes. Check the database migration.', 'Codurile nu au putut fi încărcate. Verifică migrarea bazei de date.'));
  return data as ShareCode[];
}
export async function revokeShare(id: string): Promise<void> {
  if (!supabase) throw new Error(t('The service is not configured.', 'Serviciul nu este configurat.'));
  const {data,error} = await supabase.rpc('revoke_config_share_code',{p_share_id:id});
  if (error || !data) throw new Error(t('Could not revoke this code.', 'Codul nu a putut fi revocat.'));
}
export async function redeemShare(code: string): Promise<SharePreview> {
  if (!isValidShareCode(code)) throw new Error(shareError('invalid'));
  if (!supabase) throw new Error(t('The service is not configured.', 'Serviciul nu este configurat.'));
  const {data,error} = await supabase.rpc('redeem_config_share_code',{p_code:normalizeShareCode(code)});
  if (error || !data || typeof data !== 'object') throw new Error(t('Could not verify this code. Try again.', 'Codul nu a putut fi verificat. Încearcă din nou.'));
  const result = data as Record<string,unknown>;
  const statuses: ShareStatus[] = ['invalid','expired','revoked','limit_reached','rate_limited','clone_disabled'];
  if (statuses.includes(result.status as ShareStatus)) throw new Error(shareError(result.status as ShareStatus));
  const payload = parseSharedProfile(result.payload);
  if (result.status !== 'ok' || !payload || typeof result.allow_clone !== 'boolean' || typeof result.expires_at !== 'string' || remainingShareTime(result.expires_at) === null || (result.allow_clone && typeof result.redemption_id !== 'string')) throw new Error(t('Shared data is invalid.', 'Datele partajate nu sunt valide.'));
  return {payload,allow_clone:result.allow_clone,expires_at:result.expires_at,redemption_id:typeof result.redemption_id === 'string' ? result.redemption_id : null};
}
export async function cloneShare(preview: SharePreview): Promise<Profile> {
  if (!supabase || !preview.allow_clone || !preview.redemption_id) throw new Error(t('This code does not allow cloning.', 'Acest cod nu permite clonarea.'));
  const {data,error} = await supabase.rpc('clone_config_share_code',{p_redemption_id:preview.redemption_id});
  if (error || !data || typeof data !== 'object') throw new Error(t('Could not clone this profile. Try again.', 'Profilul nu a putut fi clonat. Încearcă din nou.'));
  const result = data as Record<string,unknown>;
  if (['invalid','expired','revoked','clone_disabled'].includes(String(result.status))) throw new Error(shareError(result.status as ShareStatus));
  const payload = parseSharedProfile(result.profile);
  const profile = result.profile as Record<string,unknown> | null;
  if (result.status !== 'ok' || !payload || !profile || typeof profile.id !== 'string' || typeof profile.user_id !== 'string') throw new Error(t('Could not read the cloned profile.', 'Profilul clonat nu a putut fi citit.'));
  return {...payload,id:profile.id,user_id:profile.user_id,created_at:typeof profile.created_at==='string'?profile.created_at:undefined,updated_at:typeof profile.updated_at==='string'?profile.updated_at:undefined};
}
