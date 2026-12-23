"use client";

import { createContext, useContext } from "react";
import type { Dictionary, Locale } from "./types";
import { interpolate } from "./interpolate";

type TranslateFunction = (key: string, params?: Record<string, string | number>) => string;
type TranslateArrayFunction = (key: string) => string[];

/**
 * One chunk per language, fetched on demand. The dictionaries must not be imported
 * statically from client code: all six would land in the bundle of every page, and a
 * visitor only ever needs one. Server code imports `dictionaries` from "./dictionaries".
 */
const dictionaryLoaders: Record<Locale, () => Promise<Dictionary>> = {
  cs: () => import("./dictionaries/cs").then((m) => m.cs),
  en: () => import("./dictionaries/en").then((m) => m.en),
  de: () => import("./dictionaries/de").then((m) => m.de),
  it: () => import("./dictionaries/it").then((m) => m.it),
  fr: () => import("./dictionaries/fr").then((m) => m.fr),
  es: () => import("./dictionaries/es").then((m) => m.es),
};

/** The dictionary of a language, loaded when first asked for. */
export function loadDictionary(locale: Locale): Promise<Dictionary> {
  return dictionaryLoaders[locale]();
}

const I18nContext = createContext<{
  t: TranslateFunction;
  tArray: TranslateArrayFunction;
  locale: Locale;
  /** The whole dictionary of the active language, for components that take a section of it */
  dictionary: Dictionary;
}>({
  t: (key) => key,
  tArray: () => [],
  locale: "cs",
  // Only reachable outside LocaleProvider (isolated tests), where t() returns keys too
  dictionary: {} as Dictionary,
});

function getNestedValue(obj: Record<string, unknown>, path: string): string {
  const keys = path.split(".");
  let current: unknown = obj;
  for (const key of keys) {
    if (current == null || typeof current !== "object") return path;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === "string" ? current : path;
}

function getNestedArray(obj: Record<string, unknown>, path: string): string[] {
  const keys = path.split(".");
  let current: unknown = obj;
  for (const key of keys) {
    if (current == null || typeof current !== "object") return [];
    current = (current as Record<string, unknown>)[key];
  }
  return Array.isArray(current) ? (current as string[]) : [];
}

export function createTranslate(dictionary: Dictionary): {
  t: TranslateFunction;
  tArray: TranslateArrayFunction;
} {
  const t = (key: string, params?: Record<string, string | number>) => {
    const value = getNestedValue(dictionary as unknown as Record<string, unknown>, key);
    return interpolate(value, params);
  };
  const tArray = (key: string) => {
    return getNestedArray(dictionary as unknown as Record<string, unknown>, key);
  };
  return { t, tArray };
}

export function useTranslations() {
  return useContext(I18nContext);
}

export { I18nContext };
export type { Dictionary, Locale };
