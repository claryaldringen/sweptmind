"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useLocale } from "@/hooks/use-locale";
import {
  I18nContext,
  createTranslate,
  loadDictionary,
  type Dictionary,
  type Locale,
} from "@/lib/i18n";

const COOKIE_KEY = "sweptmind-locale";

const subscribeNever = () => () => {};

interface LocaleProviderProps {
  /** Language the server rendered the page in (cookie, else Accept-Language) */
  initialLocale: Locale;
  /** Its dictionary, sent with the page so that the first render already has texts */
  initialDictionary: Dictionary;
  children: React.ReactNode;
}

/**
 * Provides translations. Only one language is ever in memory: the server sends the
 * dictionary of the request's language along with the page, and another language is
 * fetched as its own chunk when the user's stored choice differs or they switch in
 * Settings. Until that chunk arrives the previous language stays on screen — texts
 * never fall back to raw keys.
 */
export function LocaleProvider({
  initialLocale,
  initialDictionary,
  children,
}: LocaleProviderProps) {
  const { locale: storedLocale } = useLocale();
  // During hydration useLocale() cannot know the stored choice yet (it reports "cs");
  // the server's language is the right one to hydrate with.
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const wanted = hydrated ? storedLocale : initialLocale;

  const [active, setActive] = useState({ locale: initialLocale, dictionary: initialDictionary });

  useEffect(() => {
    if (wanted === active.locale) return;
    let cancelled = false;
    loadDictionary(wanted)
      .then((dictionary) => {
        if (!cancelled) setActive({ locale: wanted, dictionary });
      })
      .catch(() => {
        // Offline and the chunk is not cached: keep the language we have
      });
    return () => {
      cancelled = true;
    };
  }, [wanted, active.locale]);

  useEffect(() => {
    document.documentElement.lang = wanted;
  }, [wanted]);

  // The server picked another language than this browser wants (cookie lost, choice
  // stored only locally): tell it, so that the next page arrives in the right one
  // instead of switching after load again.
  useEffect(() => {
    if (hydrated && wanted !== initialLocale) {
      document.cookie = `${COOKIE_KEY}=${wanted};path=/;max-age=31536000;SameSite=Lax`;
    }
  }, [hydrated, wanted, initialLocale]);

  const value = useMemo(
    () => ({
      ...createTranslate(active.dictionary),
      locale: active.locale,
      dictionary: active.dictionary,
    }),
    [active],
  );

  return <I18nContext value={value}>{children}</I18nContext>;
}
