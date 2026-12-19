import { useMemo } from "react";
import * as Localization from "expo-localization";
import type { TFunction } from "i18next";
import { useAppSettings } from "@/hooks/use-settings";
import { i18n } from "@/i18n/i18next";
import type { AppLanguage } from "@/i18n/locales";

// Fork strings live in their own `huginn` key tree, so upstream locale files stay untouched.
// The app has no Polish locale; Polish shows when the app follows the system language and the
// device prefers Polish. Every other case uses English.

const en = {
  overlay: {
    transcript: "Live transcript",
    connectionLost: "Connection to Huginn lost. The text so far is kept.",
    sessionLimit: "Huginn session limit reached. The text so far is kept.",
  },
  notice: {
    fallback: {
      noKey: "Huginn: no API key saved. Using Paseo dictation.",
      network: "Huginn is not reachable. Using Paseo dictation.",
      timeout: "Huginn did not answer in time. Using Paseo dictation.",
      unauthorized: "Huginn rejected the API key. Using Paseo dictation.",
      needsGpu: "Huginn runs on the CPU now. Using Paseo dictation.",
      badRequest: "Huginn refused the audio format. Using Paseo dictation.",
      server: "Huginn failed. Using Paseo dictation.",
    },
    unavailable: {
      noKey: "Huginn: no API key saved.",
      network: "Huginn is not reachable.",
      timeout: "Huginn did not answer in time.",
      unauthorized: "Huginn rejected the API key.",
      needsGpu: "Huginn runs on the CPU now.",
      badRequest: "Huginn refused the audio format.",
      server: "Huginn failed.",
    },
    rewriteFailed: "Huginn could not rewrite the text. The raw transcript is inserted.",
    finishTimedOut: "Huginn did not finish in time. The text so far is inserted.",
    interrupted: "Connection to Huginn lost. The text so far is inserted.",
  },
  settings: {
    title: "Huginn dictation",
    enabled: "Use Huginn for dictation",
    enabledHint: "The microphone streams to Huginn and shows the text while you speak.",
    url: "Server URL",
    urlHint: "Default: {{url}}",
    urlInvalid: "Enter an http:// or https:// URL.",
    key: "API key",
    keySaved: "A key is saved on this device.",
    keyMissing: "No key saved.",
    keyPlaceholder: "Paste a new key",
    saveKey: "Save key",
    removeKey: "Remove key",
    keySaveFailed: "Could not save the key.",
    register: "Register",
    registerHint: "pl: raw Polish. pl+: Polish, edited. en: English translation.",
    registers: {
      pl: "pl",
      "pl-plus": "pl+",
      en: "en",
    },
    fallback: "Fall back to Paseo dictation",
    fallbackHint: "Start stock Paseo dictation if Huginn fails before any text arrives.",
    dynamicVocab: "Dynamic vocabulary from the session",
    dynamicVocabHint:
      "Sends up to 30 names from the current conversation to Huginn for better spelling. Huginn does not store them.",
    test: "Test connection",
    testAction: "Test",
    testing: "Testing…",
    testResult: {
      ok: "Connected. Huginn accepted the key.",
      noKey: "Save a key first.",
      unauthorized: "Key rejected (4401).",
      needsGpu: "Huginn runs on the CPU (4503). Live text is not available now.",
      network: "Huginn is not reachable.",
      timeout: "No answer from Huginn in time.",
      badRequest: "Huginn refused the request (1008).",
      server: "Huginn failed (1011).",
      sessionLimit: "Huginn closed the stream.",
    },
    build: "App build {{version}}",
  },
};

type HuginnStrings = typeof en;

const pl: HuginnStrings = {
  overlay: {
    transcript: "Tekst na żywo",
    connectionLost: "Utracono połączenie z Huginnem. Dotychczasowy tekst zostaje.",
    sessionLimit: "Osiągnięto limit sesji Huginna. Dotychczasowy tekst zostaje.",
  },
  notice: {
    fallback: {
      noKey: "Huginn: brak klucza API. Używam dyktowania Paseo.",
      network: "Huginn jest nieosiągalny. Używam dyktowania Paseo.",
      timeout: "Huginn nie odpowiedział na czas. Używam dyktowania Paseo.",
      unauthorized: "Huginn odrzucił klucz API. Używam dyktowania Paseo.",
      needsGpu: "Huginn działa teraz na CPU. Używam dyktowania Paseo.",
      badRequest: "Huginn odrzucił format dźwięku. Używam dyktowania Paseo.",
      server: "Błąd Huginna. Używam dyktowania Paseo.",
    },
    unavailable: {
      noKey: "Huginn: brak klucza API.",
      network: "Huginn jest nieosiągalny.",
      timeout: "Huginn nie odpowiedział na czas.",
      unauthorized: "Huginn odrzucił klucz API.",
      needsGpu: "Huginn działa teraz na CPU.",
      badRequest: "Huginn odrzucił format dźwięku.",
      server: "Błąd Huginna.",
    },
    rewriteFailed: "Huginn nie przeredagował tekstu. Wstawiam surową transkrypcję.",
    finishTimedOut: "Huginn nie skończył na czas. Wstawiam dotychczasowy tekst.",
    interrupted: "Utracono połączenie z Huginnem. Wstawiam dotychczasowy tekst.",
  },
  settings: {
    title: "Dyktowanie Huginn",
    enabled: "Dyktuj przez Huginna",
    enabledHint: "Mikrofon wysyła dźwięk do Huginna, a tekst pojawia się w trakcie mówienia.",
    url: "Adres serwera",
    urlHint: "Domyślnie: {{url}}",
    urlInvalid: "Wpisz adres http:// lub https://.",
    key: "Klucz API",
    keySaved: "Klucz jest zapisany na tym urządzeniu.",
    keyMissing: "Brak zapisanego klucza.",
    keyPlaceholder: "Wklej nowy klucz",
    saveKey: "Zapisz klucz",
    removeKey: "Usuń klucz",
    keySaveFailed: "Nie udało się zapisać klucza.",
    register: "Rejestr",
    registerHint: "pl: surowy polski. pl+: polski zredagowany. en: tłumaczenie na angielski.",
    registers: {
      pl: "pl",
      "pl-plus": "pl+",
      en: "en",
    },
    fallback: "Przełącz na dyktowanie Paseo",
    fallbackHint:
      "Uruchamia standardowe dyktowanie Paseo, gdy Huginn zawiedzie zanim pojawi się tekst.",
    dynamicVocab: "Dynamiczne słownictwo z sesji",
    dynamicVocabHint:
      "Wysyła do Huginna do 30 nazw z bieżącej rozmowy, by poprawić pisownię. Huginn ich nie zapisuje.",
    test: "Test połączenia",
    testAction: "Testuj",
    testing: "Testuję…",
    testResult: {
      ok: "Połączono. Huginn przyjął klucz.",
      noKey: "Najpierw zapisz klucz.",
      unauthorized: "Klucz odrzucony (4401).",
      needsGpu: "Huginn działa na CPU (4503). Tekst na żywo jest teraz niedostępny.",
      network: "Huginn jest nieosiągalny.",
      timeout: "Huginn nie odpowiedział na czas.",
      badRequest: "Huginn odrzucił żądanie (1008).",
      server: "Błąd Huginna (1011).",
      sessionLimit: "Huginn zamknął strumień.",
    },
    build: "Wersja aplikacji {{version}}",
  },
};

export type HuginnLocale = "en" | "pl";

export const huginnResources: Record<HuginnLocale, HuginnStrings> = { en, pl };

for (const locale of ["en", "pl"] as const) {
  i18n.addResourceBundle(locale, "translation", { huginn: huginnResources[locale] }, true, false);
}

export function pickHuginnLocale(
  language: AppLanguage,
  systemLocales: readonly string[],
): HuginnLocale {
  if (language !== "system") {
    return "en";
  }
  const preferred = systemLocales[0]?.toLowerCase() ?? "";
  return preferred === "pl" || preferred.startsWith("pl-") ? "pl" : "en";
}

function deviceLocales(): string[] {
  return Localization.getLocales().map((locale) => locale.languageTag);
}

export function huginnT(locale: HuginnLocale): TFunction {
  return i18n.getFixedT(locale, "translation", "huginn");
}

/** `t` for the `huginn` key tree, in the locale that `pickHuginnLocale` chooses. */
export function useHuginnT(): TFunction {
  const { settings } = useAppSettings();
  const locale = pickHuginnLocale(settings.language, deviceLocales());
  return useMemo(() => huginnT(locale), [locale]);
}
