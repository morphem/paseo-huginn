import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/contexts/toast-context";
import {
  useDictation,
  type UseDictationOptions,
  type UseDictationResult,
} from "@/hooks/use-dictation";
import type { ListenFailure } from "./listen-client";
import { getHuginnSettings, useHuginnDictationEnabled } from "./settings";
import { useHuginnT } from "./strings";
import { stockDictationTranscript, type DictationTranscript } from "./transcript";
import { useHuginnDictation } from "./use-huginn-dictation";

export interface ComposerDictationOptions extends UseDictationOptions {
  /** Huginn only: names from the current conversation. Stock dictation never gets them. */
  getContextKeyterms?: () => readonly string[];
  /** Huginn only: the conversation the composer belongs to. */
  sessionIdentityKey?: string;
}

export interface ComposerDictationResult extends UseDictationResult {
  transcript: DictationTranscript | null;
}

type DictationRoute = "stock" | "huginn";
export type HuginnUnavailableReason = ListenFailure["kind"] | "no-key";

const FALLBACK_NOTICE_KEYS: Record<HuginnUnavailableReason, string> = {
  "no-key": "notice.fallback.noKey",
  network: "notice.fallback.network",
  timeout: "notice.fallback.timeout",
  unauthorized: "notice.fallback.unauthorized",
  "needs-gpu": "notice.fallback.needsGpu",
  "bad-request": "notice.fallback.badRequest",
  server: "notice.fallback.server",
  "session-limit": "notice.fallback.server",
};

const UNAVAILABLE_ERROR_KEYS: Record<HuginnUnavailableReason, string> = {
  "no-key": "notice.unavailable.noKey",
  network: "notice.unavailable.network",
  timeout: "notice.unavailable.timeout",
  unauthorized: "notice.unavailable.unauthorized",
  "needs-gpu": "notice.unavailable.needsGpu",
  "bad-request": "notice.unavailable.badRequest",
  server: "notice.unavailable.server",
  "session-limit": "notice.unavailable.server",
};

export function resolveUnavailableMessageKey(
  failure: ListenFailure | "no-key",
  fallbackToStock: boolean,
): string {
  const kind: HuginnUnavailableReason = failure === "no-key" ? failure : failure.kind;
  return fallbackToStock ? FALLBACK_NOTICE_KEYS[kind] : UNAVAILABLE_ERROR_KEYS[kind];
}

/**
 * The composer microphone. With Huginn enabled it streams to Huginn; otherwise it is the stock
 * daemon dictation. When Huginn fails before any text arrives and fallback is on, it switches
 * to stock Paseo dictation automatically and shows a short notice.
 */
export function useComposerDictation({
  getContextKeyterms,
  sessionIdentityKey,
  ...options
}: ComposerDictationOptions): ComposerDictationResult {
  const t = useHuginnT();
  const toast = useToast();
  const huginnEnabled = useHuginnDictationEnabled();
  const stock = useDictation(options);
  const [route, setRoute] = useState<DictationRoute>("stock");
  const routeRef = useRef<DictationRoute>("stock");
  const onErrorRef = useRef(options.onError);
  useEffect(() => {
    onErrorRef.current = options.onError;
  }, [options.onError]);

  const selectRoute = useCallback((next: DictationRoute) => {
    routeRef.current = next;
    setRoute(next);
  }, []);

  const { startDictation: startStock, isRecordingActive: stockRecordingActive } = stock;

  const handleUnavailable = useCallback(
    (failure: ListenFailure | "no-key") => {
      const { fallbackToStock } = getHuginnSettings();
      const message = t(resolveUnavailableMessageKey(failure, fallbackToStock));
      if (fallbackToStock) {
        toast.show(message, { variant: "warning" });
        selectRoute("stock");
        void startStock();
        return;
      }
      if (onErrorRef.current) {
        onErrorRef.current(new Error(message));
      } else {
        toast.error(message);
      }
    },
    [selectRoute, startStock, t, toast],
  );
  const handleNotice = useCallback(
    (message: string) => toast.show(message, { variant: "warning" }),
    [toast],
  );

  const huginn = useHuginnDictation({
    onTranscript: options.onTranscript,
    onNotice: handleNotice,
    onUnavailable: handleUnavailable,
    canStart: options.canStart,
    enableDuration: options.enableDuration,
    getContextKeyterms,
    sessionIdentityKey,
  });

  const { startDictation: startHuginn, isRecordingActive: huginnRecordingActive } = huginn;

  const startDictation = useCallback(async () => {
    if (huginnEnabled) {
      selectRoute("huginn");
      await startHuginn();
      return;
    }
    selectRoute("stock");
    await startStock();
  }, [huginnEnabled, selectRoute, startHuginn, startStock]);

  const isRecordingActive = useCallback(
    () => (routeRef.current === "huginn" ? huginnRecordingActive() : stockRecordingActive()),
    [huginnRecordingActive, stockRecordingActive],
  );

  const stockTranscript = useMemo(
    () => stockDictationTranscript(stock.partialTranscript),
    [stock.partialTranscript],
  );

  if (route === "huginn") {
    return { ...huginn, startDictation, isRecordingActive };
  }
  return { ...stock, startDictation, isRecordingActive, transcript: stockTranscript };
}
