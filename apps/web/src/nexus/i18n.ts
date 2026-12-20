export type Language = 'en' | 'ro';
const preference = 'nexus:language';

function initialLanguage(): Language {
  if (typeof window === 'undefined') return 'ro';
  try {
    const saved = localStorage.getItem(preference);
    if (saved === 'ro' || saved === 'en') return saved;
  } catch { /* Use browser language when storage is restricted. */ }
  return navigator.language.toLowerCase().startsWith('ro') ? 'ro' : 'en';
}

export const language = initialLanguage();
export const locale = language === 'ro' ? 'ro-RO' : 'en-US';
export function t(english: string, romanian: string) {
  return language === 'ro' ? romanian : english;
}

export function setLanguage(value: Language) {
  if (value === language) return;
  localStorage.setItem(preference, value);
  window.location.reload();
}
