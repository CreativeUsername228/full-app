import type { Profile } from './lib';

export const defaults = {
  mouse_model: '', dpi: 800, polling_rate: 1000, sensitivity: 1, ads_sensitivity: 1,
  native_width: 1920, native_height: 1080, custom_width: 1920, custom_height: 1080,
  refresh_rate: 144, scaling_mode: 'native',
};

export function newProfile(userId: string): Profile {
  return { ...defaults, id: crypto.randomUUID(), user_id: userId, name: '', game: 'CS2' };
}

export function sampleProfiles(): Profile[] {
  return [
    { ...newProfile(''), name: 'CS2 Competitive', custom_width: 1280, custom_height: 960, scaling_mode: 'stretched' },
    { ...newProfile(''), name: 'Valorant', game: 'Valorant', dpi: 1600, sensitivity: 0.2 },
  ];
}

export const labels = {
  name: 'Nume profil', game: 'Joc', mouse_model: 'Model mouse', dpi: 'DPI',
  polling_rate: 'Polling rate', sensitivity: 'Sensibilitate', ads_sensitivity: 'Sensibilitate ADS',
  native_width: 'Lățime nativă', native_height: 'Înălțime nativă', custom_width: 'Lățime în joc',
  custom_height: 'Înălțime în joc', refresh_rate: 'Rată de refresh', scaling_mode: 'Scalare',
};

export type FieldKey = keyof typeof labels;
export type NumericKey = { [K in FieldKey]: Profile[K] extends number ? K : never }[FieldKey];
export const integerFields: NumericKey[] = [
  'polling_rate', 'native_width', 'native_height', 'custom_width', 'custom_height', 'refresh_rate',
];
export const scaling: Record<string, string> = {
  native: 'Nativ', stretched: 'Stretched', aspect: 'Păstrează raportul', centered: 'Centrat',
};

export function diff(before: Profile, after: Profile) {
  return (Object.keys(labels) as FieldKey[]).filter(key => before[key] !== after[key]);
}

export function format(value: number | null, digits = 2) {
  return value !== null && Number.isFinite(value) ? value.toLocaleString('ro-RO', { maximumFractionDigits: digits }) : '–';
}

export function needsCalibration(profile: Profile) {
  return profile.game === 'Fortnite' || profile.game === 'Roblox';
}
