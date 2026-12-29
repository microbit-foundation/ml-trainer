/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import {
  KnownLanguageId,
  TranslationOfferDialog as SharedTranslationOfferDialog,
} from "@microbit/ui-patterns";
import { useCallback } from "react";
import { allLanguages, isUiSupported } from "../settings";
import { useSettings, useStore } from "../store";

/**
 * Offers our own translation to users reading the app through Google
 * Translate. Switching saves the language and reloads, so the page loads
 * in that language and Google has nothing to translate.
 */
const TranslationOfferDialog = () => {
  const [{ languageId }] = useSettings();
  const setLanguage = useStore((s) => s.setLanguage);
  const handleSwitchLanguage = useCallback(
    async (id: KnownLanguageId) => {
      await setLanguage(id);
      window.location.reload();
    },
    [setLanguage]
  );
  return (
    <SharedTranslationOfferDialog
      languageIds={allLanguages.filter(isUiSupported).map((l) => l.id)}
      currentLanguageId={languageId}
      onSwitchLanguage={(id) => void handleSwitchLanguage(id)}
    />
  );
};

export default TranslationOfferDialog;
