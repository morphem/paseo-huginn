import {
  buildConfigureFrame,
  buildListenUrl,
  classifyClose,
  CLOSE_NORMAL,
  CLOSE_STREAM,
  FINALIZE,
  KEEP_ALIVE,
  parseServerMessage,
  type HuginnRegister,
  type ListenFailureKind,
  type ListenSocket,
  type ListenSocketFactory,
  type ServerMessage,
} from "./listen-protocol";
import {
  applyListenResults,
  EMPTY_LISTEN_TRANSCRIPT,
  hasReceivedText,
  receivedText,
  type ListenTranscript,
} from "./listen-transcript";

// One dictation over `/v1/listen`. Audio before the socket opens waits in a buffer. Stop sends
// `Finalize` then `CloseStream` and waits for the close: the last finals, the register rewrite
// (pl-plus, en) and `Metadata` come before it. The client never logs; the key goes only to
// `createSocket`.

export const CONNECT_TIMEOUT_MS = 8_000;
export const KEEP_ALIVE_MS = 5_000;
/** 30 s of 16 kHz int16 audio, the most the client holds while it connects. */
export const MAX_PENDING_BYTES = 30 * 16_000 * 2;
export const FINISH_TIMEOUT_MS = 60_000;

export interface ListenFailure {
  kind: ListenFailureKind;
  /** True when any text (interim or final) arrived before the failure. */
  hadText: boolean;
}

export type ListenOutcome =
  | { kind: "finals"; text: string }
  | { kind: "rewritten"; text: string }
  | { kind: "rewrite-failed"; text: string }
  | { kind: "interrupted"; text: string; failure: ListenFailureKind }
  | { kind: "timed-out"; text: string }
  | { kind: "cancelled"; text: "" };

export interface ListenClientOptions {
  baseUrl: string;
  apiKey: string;
  register: HuginnRegister;
  createSocket: ListenSocketFactory;
  onTranscript(transcript: ListenTranscript): void;
  /** The stream ended before `finish()`. Called once; `finish()` then returns the text so far. */
  onFailure(failure: ListenFailure): void;
  /**
   * Names from the current conversation. When not empty, one `Configure` frame goes first on
   * open. When omitted or empty, the wire traffic is the same as without this option.
   */
  keyterms?: readonly string[];
  connectTimeoutMs?: number;
  keepAliveMs?: number;
}

export interface ListenClient {
  sendAudio(frame: ArrayBuffer): void;
  finish(): Promise<ListenOutcome>;
  cancel(): void;
}

type Phase = "connecting" | "open" | "finishing" | "closed";

interface StreamState {
  phase: Phase;
  transcript: ListenTranscript;
  rewrite: string | null;
  rewriteFailed: boolean;
  rewriteFallback: string | null;
  metadata: boolean;
  /** Why the stream closed; null for a normal close after `CloseStream`. */
  failure: ListenFailureKind | null;
  finishRequested: boolean;
}

function outcomeOf(state: StreamState): ListenOutcome {
  const text = receivedText(state.transcript) || state.rewriteFallback || "";
  // At the session limit the server finalizes, rewrites and sends Metadata before it closes.
  const complete = state.failure === null || (state.failure === "session-limit" && state.metadata);
  if (!complete) {
    return { kind: "interrupted", text, failure: state.failure ?? "network" };
  }
  if (state.rewrite) {
    return { kind: "rewritten", text: state.rewrite };
  }
  if (state.rewriteFailed) {
    return { kind: "rewrite-failed", text };
  }
  return { kind: "finals", text };
}

export function startListenClient(options: ListenClientOptions): ListenClient {
  const state: StreamState = {
    phase: "connecting",
    transcript: EMPTY_LISTEN_TRANSCRIPT,
    rewrite: null,
    rewriteFailed: false,
    rewriteFallback: null,
    metadata: false,
    failure: null,
    finishRequested: false,
  };
  const pending: ArrayBuffer[] = [];
  let pendingBytes = 0;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  let finishDeadline: ReturnType<typeof setTimeout> | undefined;
  let reportOutcome: ((outcome: ListenOutcome) => void) | null = null;

  function clearTimers() {
    clearTimeout(connectDeadline);
    clearInterval(keepAlive);
    clearTimeout(finishDeadline);
  }

  function end(failure: ListenFailureKind | null) {
    clearTimers();
    state.phase = "closed";
    state.failure = failure;
    if (reportOutcome) {
      reportOutcome(outcomeOf(state));
      reportOutcome = null;
      return;
    }
    if (failure) {
      options.onFailure({ kind: failure, hadText: hasReceivedText(state.transcript) });
    }
  }

  function sendClose() {
    clearInterval(keepAlive);
    state.phase = "finishing";
    socket.send(FINALIZE);
    socket.send(CLOSE_STREAM);
  }

  function handleMessage(message: ServerMessage) {
    switch (message.type) {
      case "Results":
        state.transcript = applyListenResults(state.transcript, {
          isFinal: message.is_final,
          start: message.start,
          duration: message.duration,
          text: message.channel.alternatives[0].transcript,
        });
        options.onTranscript(state.transcript);
        return;
      case "Huginn.Rewrite":
        state.rewrite = message.transcript.trim() || null;
        return;
      case "Huginn.RewriteFailed":
        state.rewriteFailed = true;
        state.rewriteFallback = message.transcript?.trim() || null;
        return;
      case "Metadata":
        state.metadata = true;
        return;
      default:
        // `Error` is followed by its close code, which decides. `ConfigureSuccess` and
        // `ConfigureFailure` do not change the stream: without keyterms it is ordinary dictation.
        return;
    }
  }

  const socket: ListenSocket = options.createSocket(
    { url: buildListenUrl(options.baseUrl, options.register), apiKey: options.apiKey },
    {
      onOpen() {
        if (state.phase !== "connecting") return;
        clearTimeout(connectDeadline);
        state.phase = "open";
        // Configure goes before the buffered audio. The client does not wait for the reply.
        if (options.keyterms && options.keyterms.length > 0) {
          socket.send(buildConfigureFrame(options.keyterms));
        }
        for (const frame of pending.splice(0)) socket.send(frame);
        pendingBytes = 0;
        keepAlive = setInterval(
          () => socket.send(KEEP_ALIVE),
          options.keepAliveMs ?? KEEP_ALIVE_MS,
        );
        if (state.finishRequested) sendClose();
      },
      onMessage(data) {
        if (state.phase === "closed") return;
        const message = parseServerMessage(data);
        if (message) handleMessage(message);
      },
      onClose(code) {
        if (state.phase === "closed") return;
        end(classifyClose(code, state.phase === "finishing"));
      },
    },
  );

  const connectDeadline = setTimeout(() => {
    if (state.phase !== "connecting") return;
    socket.close();
    end("timeout");
  }, options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);

  return {
    sendAudio(frame) {
      if (frame.byteLength === 0) return; // an empty frame means CloseStream to Huginn
      if (state.phase === "open") {
        socket.send(frame);
        return;
      }
      if (state.phase === "connecting" && pendingBytes + frame.byteLength <= MAX_PENDING_BYTES) {
        pending.push(frame);
        pendingBytes += frame.byteLength;
      }
    },

    finish() {
      if (state.phase === "closed") {
        return Promise.resolve(outcomeOf(state));
      }
      const outcome = new Promise<ListenOutcome>((resolve) => {
        reportOutcome = resolve;
      });
      if (state.phase === "connecting") {
        state.finishRequested = true;
      } else if (state.phase === "open") {
        sendClose();
      }
      finishDeadline = setTimeout(() => {
        const text = receivedText(state.transcript);
        clearTimers();
        state.phase = "closed";
        socket.close();
        reportOutcome?.({ kind: "timed-out", text });
        reportOutcome = null;
      }, FINISH_TIMEOUT_MS);
      return outcome;
    },

    cancel() {
      if (state.phase === "closed") return;
      clearTimers();
      state.phase = "closed";
      reportOutcome?.({ kind: "cancelled", text: "" });
      reportOutcome = null;
      socket.close(CLOSE_NORMAL, "cancelled");
    },
  };
}
