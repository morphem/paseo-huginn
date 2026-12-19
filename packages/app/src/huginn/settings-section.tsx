import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Constants from "expo-constants";
import type { SettingsInputHandle } from "@getpaseo/plugin/client/ui";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@/components/settings";
import { isNative } from "@/constants/platform";
import { testHuginnConnection, type ConnectionTestResult } from "./connection-test";
import { deleteHuginnApiKey, loadHuginnApiKey, saveHuginnApiKey } from "./key-store";
import { HUGINN_REGISTERS, isValidHuginnUrl, type HuginnRegister } from "./listen-protocol";
import { DEFAULT_HUGINN_URL, useHuginnSettingsStore } from "./settings";
import { openListenSocket } from "./socket";
import { useHuginnT } from "./strings";

type KeyState = "loading" | "saved" | "missing";
type TestState = "idle" | "testing" | ConnectionTestResult | "noKey";

const TEST_RESULT_KEYS: Record<ConnectionTestResult | "noKey", string> = {
  ok: "settings.testResult.ok",
  noKey: "settings.testResult.noKey",
  unauthorized: "settings.testResult.unauthorized",
  "needs-gpu": "settings.testResult.needsGpu",
  network: "settings.testResult.network",
  timeout: "settings.testResult.timeout",
  "bad-request": "settings.testResult.badRequest",
  server: "settings.testResult.server",
  "session-limit": "settings.testResult.sessionLimit",
};

/** "Huginn dictation" in Settings → Chat. Native only: the key needs the secure store. */
export function HuginnSettingsSection() {
  if (!isNative) {
    return null;
  }
  return <HuginnSettingsCard />;
}

function useApiKeyState() {
  const [keyState, setKeyState] = useState<KeyState>("loading");
  useEffect(() => {
    let active = true;
    void loadHuginnApiKey().then((key) => {
      if (active) setKeyState(key ? "saved" : "missing");
      return undefined;
    });
    return () => {
      active = false;
    };
  }, []);
  return { keyState, setKeyState };
}

function HuginnSettingsCard() {
  const t = useHuginnT();
  const enabled = useHuginnSettingsStore((state) => state.enabled);
  const url = useHuginnSettingsStore((state) => state.url);
  const register = useHuginnSettingsStore((state) => state.register);
  const fallbackToStock = useHuginnSettingsStore((state) => state.fallbackToStock);
  const dynamicVocab = useHuginnSettingsStore((state) => state.dynamicVocab);
  const update = useHuginnSettingsStore((state) => state.update);
  const { keyState, setKeyState } = useApiKeyState();
  const [urlError, setUrlError] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const keyInputRef = useRef<SettingsInputHandle>(null);
  const [testState, setTestState] = useState<TestState>("idle");

  const changeEnabled = useCallback((value: boolean) => update({ enabled: value }), [update]);
  const changeFallback = useCallback(
    (value: boolean) => update({ fallbackToStock: value }),
    [update],
  );
  const changeDynamicVocab = useCallback(
    (value: boolean) => update({ dynamicVocab: value }),
    [update],
  );
  const changeRegister = useCallback(
    (value: HuginnRegister) => update({ register: value }),
    [update],
  );
  const changeUrl = useCallback(
    (text: string) => {
      const next = text.trim() || DEFAULT_HUGINN_URL;
      if (!isValidHuginnUrl(next)) {
        setUrlError(t("settings.urlInvalid"));
        return;
      }
      setUrlError(null);
      update({ url: next });
    },
    [t, update],
  );
  const saveKey = useCallback(async () => {
    const draft = keyDraft.trim();
    if (!draft) return;
    try {
      await saveHuginnApiKey(draft);
      setKeyError(null);
      setKeyDraft("");
      keyInputRef.current?.replaceText("");
      setKeyState("saved");
      setTestState("idle");
    } catch {
      setKeyError(t("settings.keySaveFailed"));
    }
  }, [keyDraft, setKeyState, t]);
  const removeKey = useCallback(async () => {
    try {
      await deleteHuginnApiKey();
      setKeyError(null);
      setKeyState("missing");
      setTestState("idle");
    } catch {
      setKeyError(t("settings.keySaveFailed"));
    }
  }, [setKeyState, t]);
  const runTest = useCallback(async () => {
    setTestState("testing");
    const apiKey = await loadHuginnApiKey();
    if (!apiKey) {
      setTestState("noKey");
      return;
    }
    setTestState(
      await testHuginnConnection({ baseUrl: url, apiKey, createSocket: openListenSocket }),
    );
  }, [url]);

  const registerOptions = useMemo(
    () => HUGINN_REGISTERS.map((value) => ({ value, label: t(`settings.registers.${value}`) })),
    [t],
  );
  const keyHint = keyState === "saved" ? t("settings.keySaved") : t("settings.keyMissing");
  const testHint =
    testState === "idle" || testState === "testing" ? undefined : t(TEST_RESULT_KEYS[testState]);
  const testLabel = testState === "testing" ? t("settings.testing") : t("settings.testAction");
  const version = Constants.expoConfig?.version;
  const buildText = version ? t("settings.build", { version }) : null;
  const enabledHint = buildText
    ? `${t("settings.enabledHint")} ${buildText}`
    : t("settings.enabledHint");

  return (
    <SettingsSection title={t("settings.title")}>
      <SettingsCard>
        <SettingsSwitch
          label={t("settings.enabled")}
          hint={enabledHint}
          value={enabled}
          onValueChange={changeEnabled}
        />
        <SettingsInput
          label={t("settings.url")}
          hint={t("settings.urlHint", { url: DEFAULT_HUGINN_URL })}
          error={urlError}
          initialValue={url}
          placeholder={DEFAULT_HUGINN_URL}
          onChangeText={changeUrl}
        />
        <SettingsInput
          ref={keyInputRef}
          label={t("settings.key")}
          hint={keyState === "loading" ? undefined : keyHint}
          error={keyError}
          placeholder={t("settings.keyPlaceholder")}
          secureTextEntry
          onChangeText={setKeyDraft}
        />
        <SettingsAction
          label={t("settings.saveKey")}
          actionLabel={t("settings.saveKey")}
          onPress={saveKey}
          disabled={!keyDraft.trim()}
        />
        {keyState === "saved" ? (
          <SettingsAction
            label={t("settings.removeKey")}
            actionLabel={t("settings.removeKey")}
            onPress={removeKey}
          />
        ) : null}
        <SettingsSelect
          label={t("settings.register")}
          hint={t("settings.registerHint")}
          value={register}
          options={registerOptions}
          onValueChange={changeRegister}
        />
        <SettingsSwitch
          label={t("settings.fallback")}
          hint={t("settings.fallbackHint")}
          value={fallbackToStock}
          onValueChange={changeFallback}
        />
        <SettingsSwitch
          label={t("settings.dynamicVocab")}
          hint={t("settings.dynamicVocabHint")}
          value={dynamicVocab}
          onValueChange={changeDynamicVocab}
        />
        <SettingsAction
          label={t("settings.test")}
          hint={testHint}
          actionLabel={testLabel}
          onPress={runTest}
          disabled={testState === "testing"}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
