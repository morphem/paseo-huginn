import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Buffer } from "buffer";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { AudioCaptureStartError, type AudioCaptureStartFailure } from "@/audio";
import { useDictationAudioSource } from "@/hooks/use-dictation-audio-source";
import {
  DURATION_TICK_MS,
  type DictationStatus,
  type UseDictationResult,
} from "@/hooks/use-dictation.shared";
import { generateMessageId } from "@/types/stream";
import { loadHuginnApiKey } from "./key-store";
import {
  startListenClient,
  type ListenClient,
  type ListenFailure,
  type ListenOutcome,
} from "./listen-client";
import { HUGINN_SAMPLE_RATE, HuginnUrlError, type ListenSocketFactory } from "./listen-protocol";
import { EMPTY_LISTEN_TRANSCRIPT, committedText, type ListenTranscript } from "./listen-transcript";
import { toHuginnPcm } from "./resample";
import { getHuginnSettings } from "./settings";
import { openListenSocket } from "./socket";
import { useHuginnT } from "./strings";
import type { DictationTranscript } from "./transcript";

export interface UseHuginnDictationOptions {
  onTranscript: (text: string, meta: { requestId: string }) => void;
  /** A short message for the user, for example after a failed rewrite. */
  onNotice: (message: string) => void;
  /** Huginn failed before any text arrived. The caller can start another dictation. */
  onUnavailable: (failure: ListenFailure | "no-key") => void;
  canStart?: () => boolean;
  enableDuration?: boolean;
  createSocket?: ListenSocketFactory;
  /**
   * Names from the current conversation (EXP-05). Called once on the microphone press; must be
   * synchronous and free of I/O. Omit it when the dynamic vocabulary setting is off.
   */
  getContextKeyterms?: () => readonly string[];
  /**
   * The conversation the composer belongs to, for example `serverId:agentId`. When it changes
   * while the API key loads, the start is dropped, so no audio or keyterms reach the wrong one.
   */
  sessionIdentityKey?: string;
}

export interface UseHuginnDictationResult extends UseDictationResult {
  transcript: DictationTranscript | null;
}

// Both Android capture and web capture give 16 kHz int16 mono (see resample.ts).
const CAPTURE_SAMPLE_RATE = HUGINN_SAMPLE_RATE;
const KEEP_AWAKE_TAG = "huginn-dictation";

export function useHuginnDictation(options: UseHuginnDictationOptions): UseHuginnDictationResult {
  const t = useHuginnT();
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const [status, setStatus] = useState<DictationStatus>("idle");
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [duration, setDuration] = useState(0);
  const [startError, setStartError] = useState<AudioCaptureStartFailure | null>(null);
  const [transcript, setTranscript] = useState<ListenTranscript>(EMPTY_LISTEN_TRANSCRIPT);
  const [notice, setNotice] = useState<string | null>(null);
  const clientRef = useRef<ListenClient | null>(null);
  const isRecordingRef = useRef(false);
  const busyRef = useRef(false);
  const durationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopDuration = useCallback(() => {
    if (durationTimerRef.current) clearInterval(durationTimerRef.current);
    durationTimerRef.current = null;
  }, []);

  const audio = useDictationAudioSource({
    onPcmSegment: (pcm16Base64) => {
      const bytes = Buffer.from(pcm16Base64, "base64");
      clientRef.current?.sendAudio(toHuginnPcm(bytes, CAPTURE_SAMPLE_RATE));
    },
    onInterruption: () => {
      stopDuration();
      setNotice(t("overlay.connectionLost"));
    },
  });
  const audioRef = useRef(audio);
  useEffect(() => {
    audioRef.current = audio;
  });

  const resetState = useCallback(() => {
    stopDuration();
    clientRef.current = null;
    isRecordingRef.current = false;
    setIsRecording(false);
    setIsProcessing(false);
    setStatus("idle");
    setDuration(0);
    setTranscript(EMPTY_LISTEN_TRANSCRIPT);
    setNotice(null);
  }, [stopDuration]);

  const handleFailure = useCallback(
    (failure: ListenFailure) => {
      const stopAudio = audioRef.current.stop().catch(() => undefined);
      stopDuration();
      if (!failure.hadText) {
        resetState();
        // Wait for the microphone to release before a fallback starts capture.
        void stopAudio.then(() => {
          optionsRef.current.onUnavailable(failure);
          return undefined;
        });
        return;
      }
      void stopAudio;
      // The text so far stays in the overlay; Accept inserts it.
      setNotice(
        failure.kind === "session-limit" ? t("overlay.sessionLimit") : t("overlay.connectionLost"),
      );
    },
    [resetState, stopDuration, t],
  );

  const startDictation = useCallback(async () => {
    if (busyRef.current || isRecordingRef.current) return;
    if (optionsRef.current.canStart && !optionsRef.current.canStart()) return;
    busyRef.current = true;
    try {
      setStartError(null);
      setNotice(null);
      setTranscript(EMPTY_LISTEN_TRANSCRIPT);
      // Freeze the conversation and its names before the await, on the press itself.
      const identity = optionsRef.current.sessionIdentityKey;
      const keyterms = optionsRef.current.getContextKeyterms?.() ?? [];
      const apiKey = await loadHuginnApiKey();
      if (optionsRef.current.sessionIdentityKey !== identity) {
        // The composer moved to another conversation while the key loaded.
        return;
      }
      if (!apiKey) {
        optionsRef.current.onUnavailable("no-key");
        return;
      }
      const settings = getHuginnSettings();
      let client: ListenClient;
      try {
        client = startListenClient({
          baseUrl: settings.url,
          apiKey,
          register: settings.register,
          createSocket: optionsRef.current.createSocket ?? openListenSocket,
          keyterms,
          onTranscript: setTranscript,
          onFailure: (failure) => {
            if (clientRef.current === client) handleFailure(failure);
          },
        });
      } catch (error) {
        if (error instanceof HuginnUrlError) {
          optionsRef.current.onUnavailable({ kind: "bad-request", hadText: false });
          return;
        }
        throw error;
      }
      clientRef.current = client;
      isRecordingRef.current = true;
      setIsRecording(true);
      setStatus("recording");
      setDuration(0);
      try {
        await audioRef.current.start();
      } catch (error) {
        client.cancel();
        resetState();
        setStartError(error instanceof AudioCaptureStartError ? error.reason : "startFailed");
        return;
      }
      if (clientRef.current !== client) {
        // The stream already failed or was cancelled while the microphone started.
        await audioRef.current.stop().catch(() => undefined);
        return;
      }
      if (optionsRef.current.enableDuration && !durationTimerRef.current) {
        durationTimerRef.current = setInterval(
          () => setDuration((previous) => previous + 1),
          DURATION_TICK_MS,
        );
      }
    } finally {
      busyRef.current = false;
    }
  }, [handleFailure, resetState]);

  const cancelDictation = useCallback(async () => {
    const client = clientRef.current;
    if (!client && !isRecordingRef.current) return;
    client?.cancel();
    resetState();
    await audioRef.current.stop().catch(() => undefined);
  }, [resetState]);

  const deliver = useCallback(
    (outcome: ListenOutcome) => {
      resetState();
      if (outcome.kind === "cancelled") {
        return;
      }
      const text = outcome.text.trim();
      if (text) {
        optionsRef.current.onTranscript(text, { requestId: generateMessageId() });
        if (outcome.kind === "rewrite-failed") {
          optionsRef.current.onNotice(t("notice.rewriteFailed"));
        } else if (outcome.kind === "timed-out") {
          optionsRef.current.onNotice(t("notice.finishTimedOut"));
        } else if (outcome.kind === "interrupted") {
          optionsRef.current.onNotice(t("notice.interrupted"));
        }
      } else if (outcome.kind === "interrupted") {
        optionsRef.current.onNotice(t("notice.unavailable.network"));
      } else if (outcome.kind === "timed-out") {
        optionsRef.current.onNotice(t("notice.unavailable.timeout"));
      }
    },
    [resetState, t],
  );

  const confirmDictation = useCallback(async () => {
    const client = clientRef.current;
    if (!client || !isRecordingRef.current || busyRef.current) return;
    busyRef.current = true;
    try {
      stopDuration();
      setIsProcessing(true);
      setStatus("uploading");
      await audioRef.current.stop().catch(() => undefined);
      isRecordingRef.current = false;
      setIsRecording(false);
      const outcome = await client.finish();
      if (clientRef.current !== client) return; // cancelled while finishing
      deliver(outcome);
    } finally {
      busyRef.current = false;
    }
  }, [deliver, stopDuration]);

  useEffect(() => {
    if (!isRecording) return;
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
    };
  }, [isRecording]);

  useEffect(
    () => () => {
      clientRef.current?.cancel();
      clientRef.current = null;
      if (durationTimerRef.current) clearInterval(durationTimerRef.current);
    },
    [],
  );

  const isRecordingActive = useCallback(() => isRecordingRef.current, []);
  const clearStartError = useCallback(() => setStartError(null), []);
  const noop = useCallback(() => undefined, []);
  const noopAsync = useCallback(async () => undefined, []);

  const overlayTranscript = useMemo<DictationTranscript | null>(() => {
    const committed = committedText(transcript);
    if (!committed && !transcript.interim && !notice) return null;
    return { committed, live: transcript.interim, notice };
  }, [notice, transcript]);

  return {
    isRecording,
    isRecordingActive,
    isProcessing,
    partialTranscript: committedText(transcript),
    volume: audio.volume,
    duration,
    error: null,
    startError,
    clearStartError,
    status: status === "recording" && audio.isPaused ? "paused" : status,
    startDictation,
    cancelDictation,
    confirmDictation,
    retryFailedDictation: noopAsync,
    discardFailedDictation: noop,
    reset: resetState,
    transcript: overlayTranscript,
  };
}
