/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
/**
 * Runs inline at the top of <head>, before the page loads (see the
 * inline-head-script plugin in vite.config.ts), so keep its imports small.
 *
 * Chrome decides whether to translate the page from <html lang> before the
 * app renders. So set it now, from the language the app will start in: the
 * same choice as `defaultSettings.languageId`.
 *
 * Only live translations count: the preview flag isn't available here, so
 * on beta a preview language starts as English until the app renders.
 */
import { initDocumentLanguage } from "@microbit/ui-patterns/startup";
import {
  allLanguages,
  getRememberedLanguage,
  getWebDefaultLanguage,
} from "./languages";

initDocumentLanguage(
  getRememberedLanguage() ??
    getWebDefaultLanguage(
      new URLSearchParams(window.location.search).get("l"),
      navigator.languages
    ),
  allLanguages.filter((l) => l.ui === true).map((l) => l.id)
);
