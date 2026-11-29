import { useCallback, useMemo, useRef, useState } from "react";
import { useToast } from "@/contexts/toast-context";
import {
  useDictation,
  type UseDictationOptions,
  type UseDictationResult,
} from "@/hooks/use-dictation";
import type { ListenFailure } from "./listen-client";
import { useHuginnDictationEnabled } from "./settings";
import { useHuginnT } from "./strings";
import { stockDictationTranscript, type DictationTranscript } from "./transcript";
import { useHuginnDictation } from "./use-huginn-dictation";

export interface ComposerDictationResult extends UseDictationResult {
  transcript: DictationTranscript | null;
}

type DictationRoute = "stock" | "huginn";

const UNAVAILABLE_KEYS: Record<ListenFailure["kind"] | "no-key", string> = {
  "no-key": "notice.fallback.noKey",
  network: "notice.fallback.network",
  timeout: "notice.fallback.timeout",
  unauthorized: "notice.fallback.unauthorized",
  "needs-gpu": "notice.fallback.needsGpu",
  "bad-request": "notice.fallback.badRequest",
  server: "notice.fallback.server",
  "session-limit": "notice.fallback.server",
};

/**
 * The composer microphone. With Huginn enabled it streams to Huginn; otherwise it is the stock
 * daemon dictation. The result has the stock shape plus the overlay transcript.
 */
export function useComposerDictation(options: UseDictationOptions): ComposerDictationResult {
  const t = useHuginnT();
  const toast = useToast();
  const huginnEnabled = useHuginnDictationEnabled();
  const stock = useDictation(options);
  const [route, setRoute] = useState<DictationRoute>("stock");
  const routeRef = useRef<DictationRoute>("stock");

  const selectRoute = useCallback((next: DictationRoute) => {
    routeRef.current = next;
    setRoute(next);
  }, []);

  const handleUnavailable = useCallback(
    (failure: ListenFailure | "no-key") => {
      const kind = failure === "no-key" ? failure : failure.kind;
      toast.error(t(UNAVAILABLE_KEYS[kind]));
    },
    [t, toast],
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
  });

  const { startDictation: startHuginn } = huginn;
  const { startDictation: startStock, isRecordingActive: stockRecordingActive } = stock;
  const { isRecordingActive: huginnRecordingActive } = huginn;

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
