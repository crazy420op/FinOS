"use client";

import { useEffect, useState, useCallback } from "react";
import { Locale, LOCALES, translate } from "./i18n";

const STORAGE_KEY = "finos.locale";

// Simple global event so all hook instances stay in sync.
const listeners = new Set<(l: Locale) => void>();
let current: Locale = "en";

function readStored(): Locale {
  if (typeof window === "undefined") return "en";
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v && LOCALES.some((l) => l.code === v)) return v as Locale;
  } catch {
    /* ignore */
  }
  return "en";
}

function writeStored(l: Locale) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, l);
  } catch {
    /* ignore */
  }
}

export function useLocale() {
  const [locale, setLocaleState] = useState<Locale>(current);

  useEffect(() => {
    // On mount, hydrate from storage.
    const stored = readStored();
    if (stored !== current) {
      current = stored;
    }
    setLocaleState(current);
    const fn = (l: Locale) => setLocaleState(l);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);

  const setLocale = useCallback((l: Locale) => {
    current = l;
    writeStored(l);
    listeners.forEach((fn) => fn(l));
  }, []);

  const t = useCallback((key: string) => translate(locale, key), [locale]);

  return { locale, setLocale, t };
}
