/**
 * (c) 2023, Center for Computational Thinking and Design at Aarhus University and contributors
 * Modifications (c) 2024, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import {
  getDefaultLanguageId,
  type KnownLanguageId,
} from "@microbit/ui-patterns";
import { flags } from "./flags";
import {
  allLanguages,
  getRememberedLanguage,
  getWebDefaultLanguage,
  Language,
  supportedLanguageIds,
} from "./languages";
import { DataSamplesView, TourTriggerName } from "./model";
import { isNativePlatform } from "./platform";

export { allLanguages, type Language } from "./languages";

export const getMakeCodeLang = (languageId: string): string =>
  allLanguages.find((l) => l.id === languageId)?.makeCode ? languageId : "en";

/**
 * Languages with UI translations covering the native (iOS/Android) app's
 * additional strings. Other languages still appear in the picker on native,
 * but as 'partially supported' — missing strings fall back to English —
 * and are never auto-selected on first run. Add ids here as translations
 * land.
 */
export const nativeLanguageIds: KnownLanguageId[] = [
  "en",
  "en-US",
  "nl",
  "fr",
  "pl",
  "es-ES",
  "pt-BR",
  "vi",
  "lo",
];

/**
 * Whether the language's UI translation is enabled in this build.
 *
 * Preview languages are enabled on beta only, so their translations can be
 * reviewed before going live.
 */
export const isUiEnabled = (
  language: Language,
  previewEnabled: boolean = flags.translationPreview
): boolean =>
  language.ui === true || (language.ui === "preview" && previewEnabled);

/**
 * Whether the app's UI is translated into the language here: enabled in
 * this build and, on native, covering the native strings.
 */
export const isUiSupported = (language: Language): boolean => {
  if (isNativePlatform() && !nativeLanguageIds.includes(language.id)) {
    return false;
  }
  return isUiEnabled(language);
};

/**
 * Match the user's preferred languages (from browser/OS) to supported languages.
 */
export const matchLanguage = (requestedLanguages: readonly string[]): string =>
  getDefaultLanguageId({
    autoSelectableIds: supportedLanguageIds,
    requestedLanguages,
  });

/**
 * Language ids that may be auto-selected on first run on native: those
 * covering the native strings whose UI translation is enabled in this build.
 *
 * Parameters default from the environment and exist for testing.
 */
export const autoSelectableLanguageIds = (
  languages: readonly Language[] = allLanguages,
  previewEnabled: boolean = flags.translationPreview,
  nativeIds: readonly string[] = nativeLanguageIds
): string[] =>
  languages
    .filter((l) => nativeIds.includes(l.id) && isUiEnabled(l, previewEnabled))
    .map((l) => l.id);

/**
 * Get the initial language, checking URL parameter first, then OS/browser
 * preference.
 *
 * On native, languages are only auto-selected if fully supported
 * ({@link nativeLanguageIds}); for others we stay in English so the user
 * makes an informed choice via the language dialog, which explains the
 * level of support. The URL parameter (typically the site language passed
 * along when following a link from microbit.org) is a hint rather than an
 * explicit choice, so gets the same treatment.
 *
 * Parameters default from the environment and exist for testing.
 */
export const getDefaultLanguage = (
  languageParam: string | null = new URLSearchParams(
    window.location.search
  ).get("l"),
  osLanguages: readonly string[] = navigator.languages,
  native: boolean = isNativePlatform()
): string =>
  // On native only fully supported languages may be auto-selected; on the
  // web any supported language may be.
  native
    ? getDefaultLanguageId({
        autoSelectableIds: autoSelectableLanguageIds(),
        languageHint: languageParam,
        requestedLanguages: osLanguages,
      })
    : getWebDefaultLanguage(languageParam, osLanguages);

export const defaultSettings: Settings = {
  // The <head> script (head.ts) sets <html lang> the same way, so the page
  // is in this language from the start and Chrome doesn't translate it.
  // The saved settings arrive later, from IndexedDB, so use their copy.
  languageId: getRememberedLanguage() ?? getDefaultLanguage(),
  showPreSaveHelp: true,
  showPreTrainHelp: true,
  showPreDownloadHelp: true,
  toursCompleted: [],
  dataSamplesView: DataSamplesView.Graph,
  showGraphs: true,
  graphColorScheme: "default",
  graphLineScheme: "solid",
  graphLineWeight: "default",
};

export type GraphColorScheme = "default" | "color-blind-1" | "color-blind-2";
export const graphColorSchemeOptions: GraphColorScheme[] = [
  "default",
  "color-blind-1",
  "color-blind-2",
];

export type GraphLineScheme = "solid" | "accessible";
export const graphLineSchemeOptions: GraphLineScheme[] = [
  "solid",
  "accessible",
];

export type GraphLineWeight = "default" | "thick";
export const graphLineWeightOptions: GraphLineWeight[] = ["default", "thick"];

export interface Settings {
  languageId: string;
  showPreSaveHelp: boolean;
  showPreTrainHelp: boolean;
  showPreDownloadHelp: boolean;
  toursCompleted: TourTriggerName[];
  dataSamplesView: DataSamplesView;
  showGraphs: boolean;
  graphColorScheme: GraphColorScheme;
  graphLineScheme: GraphLineScheme;
  graphLineWeight: GraphLineWeight;
  /**
   * The micro:bit Bluetooth name, used to filter for a specific device during pairing.
   * Set from user input (Bluetooth pattern dialog) or derived from USB device ID after flashing.
   * Persisted so it can be reused across sessions and between data connection/download flows.
   */
  bluetoothMicrobitName?: string;
  /**
   * List of bonded Bluetooth device ids.
   * The connection library needs us to store this because iOS doesn't
   * have API for checking whether a device is bonded.
   */
  bondedDevices?: string[];
  /**
   * The user's analytics consent decision on the native (Capacitor)
   * build. Web builds use the shared-assets cookie modal instead and
   * ignore this field.
   *
   * `undefined` means the user has not been asked yet — the consent UI
   * uses this to decide whether to prompt on first run. Analytics events
   * must not be emitted while this is `undefined` or `"denied"`.
   */
  analyticsConsent?: "granted" | "denied";
}
