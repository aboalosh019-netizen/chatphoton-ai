"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { DirectionProvider } from "@/components/ui/direction";
import {
  dictionaries,
  getDirection,
  type Dictionary,
  type Direction,
  type Locale,
} from "@/config/i18n";

const LOCALE_STORAGE_KEY = "nexa.locale";

let clientLocaleCache: Locale | null = null;
const localeListeners = new Set<() => void>();

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return "en";
  if (clientLocaleCache) return clientLocaleCache;
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    clientLocaleCache = raw === "ar" ? "ar" : "en";
  } catch {
    clientLocaleCache = "en";
  }
  return clientLocaleCache;
}

function writeStoredLocale(next: Locale): void {
  clientLocaleCache = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota / private-browsing failures gracefully.
    }
  }
  for (const listener of localeListeners) {
    listener();
  }
}

function subscribeLocale(listener: () => void): () => void {
  localeListeners.add(listener);
  return () => {
    localeListeners.delete(listener);
  };
}

function getServerLocaleSnapshot(): Locale {
  return "en";
}

interface LocaleContextValue {
  readonly locale: Locale;
  readonly dir: Direction;
  readonly t: Dictionary;
  readonly setLocale: (next: Locale) => void;
  readonly toggleLocale: () => void;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({ children }: { readonly children: ReactNode }) {
  const locale = useSyncExternalStore(
    subscribeLocale,
    readStoredLocale,
    getServerLocaleSnapshot,
  );

  const dir = getDirection(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const setLocale = useCallback((next: Locale) => {
    writeStoredLocale(next);
  }, []);

  const toggleLocale = useCallback(() => {
    writeStoredLocale(readStoredLocale() === "en" ? "ar" : "en");
  }, []);

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      dir,
      t: dictionaries[locale],
      setLocale,
      toggleLocale,
    }),
    [locale, dir, setLocale, toggleLocale],
  );

  return (
    <LocaleContext.Provider value={value}>
      <DirectionProvider dir={dir}>{children}</DirectionProvider>
    </LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    throw new Error("useLocale must be used within a LocaleProvider.");
  }
  return ctx;
}
