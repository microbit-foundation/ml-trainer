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
 * app renders. So set it now, to the language the app will start in: the
 * same choice as `defaultSettings.languageId`.
 */
import { initDocumentLanguage } from "@microbit/ui-patterns/startup";
import { getRememberedLanguage, getWebDefaultLanguage } from "./languages";

initDocumentLanguage(
  getRememberedLanguage() ??
    getWebDefaultLanguage(
      new URLSearchParams(window.location.search).get("l"),
      navigator.languages
    )
);
