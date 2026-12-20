import { t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import type { Notify } from './model';

export function useStored<T>(key: string, initial: T, notify: Notify, parse?: (value: unknown) => T) {
  const failed = useRef(false);
  const [value, setValue] = useState<T>(() => {
    try {
      const text = localStorage.getItem(key);
      if (text === null) return initial;
      const value = JSON.parse(text);
      if (parse) return parse(value);
      if (typeof value !== typeof initial || (initial !== null && (value === null || Array.isArray(value) !== Array.isArray(initial)))) throw new Error();
      return value as T;
    } catch {
      failed.current = true;
      return initial;
    }
  });
  const previous = useRef(value);
  useEffect(() => {
    if (failed.current) {
      notify(t("Local data is unavailable. Changes will only last for this session.", "Datele locale nu sunt disponibile. Schimbările rămân doar în această sesiune."), true);
      return;
    }
    if (previous.current === value) return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
      previous.current = value;
    } catch {
      notify(t("Could not save locally. Check available storage before closing the app.", "Nu am putut salva local. Verifică spațiul disponibil înainte să închizi aplicația."), true);
    }
  }, [value, key, notify]);
  return [value, setValue] as const;
}
