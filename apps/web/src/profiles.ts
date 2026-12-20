import { t, locale } from './nexus/i18n';
import type { Profile } from './lib';

export const defaults = {
  mouse_model: '', dpi: 800, polling_rate: 1000, sensitivity: 1, ads_sensitivity: 1,
  native_width: 1920, native_height: 1080, custom_width: 1920, custom_height: 1080,
  refresh_rate: 144, scaling_mode: 'native',
};

export function newProfile(userId: string): Profile {
  return { ...defaults, id: crypto.randomUUID(), user_id: userId, name: '', game: 'CS2' };
}

export const labels = {
  name: t('Profile name', 'Nume profil'), game: t('Game', 'Joc'), mouse_model: t('Mouse model', 'Model mouse'), dpi: 'DPI',
  polling_rate: 'Polling rate', sensitivity: t('Sensitivity', 'Sensibilitate'), ads_sensitivity: t('ADS sensitivity', 'Sensibilitate ADS'),
  native_width: t('Native width', 'Lățime nativă'), native_height: t('Native height', 'Înălțime nativă'), custom_width: t('In-game width', 'Lățime în joc'),
  custom_height: t('In-game height', 'Înălțime în joc'), refresh_rate: t('Refresh rate', 'Rată de refresh'), scaling_mode: t('Scaling', 'Scalare'),
};

export type FieldKey = keyof typeof labels;
export type NumericKey = { [K in FieldKey]: Profile[K] extends number ? K : never }[FieldKey];
export const integerFields: NumericKey[] = [
  'polling_rate', 'native_width', 'native_height', 'custom_width', 'custom_height', 'refresh_rate',
];
export const scaling: Record<string, string> = {
  native: t('Native', 'Nativ'), stretched: 'Stretched', aspect: t('Keep aspect ratio', 'Păstrează raportul'), centered: t('Centered', 'Centrat'),
};

export function diff(before: Profile, after: Profile) {
  return (Object.keys(labels) as FieldKey[]).filter(key => before[key] !== after[key]);
}

export function format(value: number | null, digits = 2) {
  return value !== null && Number.isFinite(value) ? value.toLocaleString(locale, { maximumFractionDigits: digits }) : '–';
}

const yaw = new Map([['cs2', 0.022], ['valorant', 0.07]]);
export const gameYaw = (game: string) => yaw.get(game.trim().toLowerCase());
export const needsCalibration = (profile: Profile) => gameYaw(profile.game) === undefined;
