/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
// Also bundled into the <head> script (see head.ts), so it imports only
// the React-free start-up entry point.
import type { KnownLanguageId } from "@microbit/ui-patterns";
import { getDefaultLanguageId } from "@microbit/ui-patterns/startup";

type Translation = "preview" | boolean;

/**
 * Per-language support flags. Names and display order come from
 * @microbit/ui-patterns' language registry; this list holds only what the
 * registry can't know: this app's support axes.
 */
export interface Language {
  // Typo-proof: the shared registry's id union, so `tsc` catches an id the
  // family doesn't know.
  id: KnownLanguageId;
  // Language supported in this app's UI.
  ui: Translation;
  // Language supported in Microsoft MakeCode editor.
  makeCode: boolean;
}

// Tag new languages with `ui: "preview"` to enable for beta only.
// Adding a new language? Ensure the project links work, or add a temporary
// redirect on microbit.org to fallback on not having a language path.
export const allLanguages: Language[] = [
  { id: "en", ui: true, makeCode: true },
  { id: "en-US", ui: true, makeCode: true },
  { id: "ar", ui: false, makeCode: true },
  { id: "bg", ui: false, makeCode: true },
  { id: "ca", ui: true, makeCode: true },
  { id: "cs", ui: false, makeCode: true },
  { id: "cy", ui: false, makeCode: true },
  { id: "da", ui: false, makeCode: true },
  { id: "de", ui: false, makeCode: true },
  { id: "el", ui: false, makeCode: true },
  { id: "es-ES", ui: true, makeCode: true },
  { id: "fi", ui: false, makeCode: true },
  { id: "fr", ui: true, makeCode: true },
  { id: "gn", ui: false, makeCode: true },
  { id: "he", ui: false, makeCode: true },
  { id: "hu", ui: false, makeCode: true },
  { id: "is", ui: false, makeCode: true },
  { id: "it", ui: false, makeCode: true },
  { id: "ja", ui: true, makeCode: true },
  { id: "ko", ui: true, makeCode: true },
  { id: "lo", ui: true, makeCode: true },
  { id: "nl", ui: true, makeCode: true },
  { id: "nb", ui: false, makeCode: true },
  { id: "nn-NO", ui: false, makeCode: true },
  { id: "pl", ui: true, makeCode: true },
  { id: "pt-BR", ui: true, makeCode: true },
  { id: "pt-PT", ui: false, makeCode: true },
  { id: "ru", ui: false, makeCode: true },
  { id: "si-LK", ui: false, makeCode: true },
  { id: "sk", ui: false, makeCode: true },
  { id: "sr", ui: false, makeCode: true },
  { id: "sv-SE", ui: false, makeCode: true },
  { id: "tr", ui: false, makeCode: true },
  { id: "uk", ui: false, makeCode: true },
  { id: "vi", ui: true, makeCode: true },
  { id: "zh-CN", ui: false, makeCode: true },
  { id: "zh-TW", ui: true, makeCode: true },
];

export const supportedLanguageIds = allLanguages.map((l) => l.id);

/**
 * The first-run language on the web, where any listed language may be
 * auto-selected: the `?l=` hint, then the browser languages.
 */
export const getWebDefaultLanguage = (
  languageHint: string | null,
  requestedLanguages: readonly string[]
): string =>
  getDefaultLanguageId({
    autoSelectableIds: supportedLanguageIds,
    languageHint,
    requestedLanguages,
  });

const rememberedLanguageKey = "languageId";

/**
 * Keeps a copy of the language setting in local storage. The settings
 * themselves are in IndexedDB (or SQLite), which can't be read before the
 * page loads, and the <head> script needs the language then.
 */
export const rememberLanguage = (languageId: string): void => {
  try {
    localStorage.setItem(rememberedLanguageKey, languageId);
  } catch {
    // Storage blocked or full: we fall back to the browser languages.
  }
};

/**
 * The copy kept by `rememberLanguage`, if it's still one of ours.
 */
export const getRememberedLanguage = (): string | undefined => {
  let value: string | null;
  try {
    value = localStorage.getItem(rememberedLanguageKey);
  } catch {
    return undefined;
  }
  const lower = value?.toLowerCase();
  return supportedLanguageIds.find((id) => id.toLowerCase() === lower);
};
