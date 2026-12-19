import { z } from "zod";

// The Deepgram live protocol as Huginn serves it at `/v1/listen`
// (huginn-listen `docs/streaming-stt.md`). Only the fields the app reads are parsed.

export const HUGINN_REGISTERS = ["pl", "pl-plus", "en"] as const;
export type HuginnRegister = (typeof HUGINN_REGISTERS)[number];

export const HUGINN_SAMPLE_RATE = 16_000;

export const CLOSE_NORMAL = 1000;
export const CLOSE_BAD_REQUEST = 1008;
export const CLOSE_INTERNAL = 1011;
export const CLOSE_BAD_KEY = 4401;
export const CLOSE_NEEDS_GPU = 4503;

/** Why a stream ended without a normal close. */
export type ListenFailureKind =
  | "network"
  | "timeout"
  | "unauthorized"
  | "needs-gpu"
  | "bad-request"
  | "server"
  | "session-limit";

/**
 * The failure for a close code. `finishing` is true after the client sent `CloseStream`: then
 * 1000 is the normal end (null). Before it, 1000 means the server ended the stream (the
 * 30-minute session limit).
 */
export function classifyClose(code: number, finishing: boolean): ListenFailureKind | null {
  switch (code) {
    case CLOSE_NORMAL:
      return finishing ? null : "session-limit";
    case CLOSE_BAD_KEY:
      return "unauthorized";
    case CLOSE_NEEDS_GPU:
      return "needs-gpu";
    case CLOSE_BAD_REQUEST:
      return "bad-request";
    case CLOSE_INTERNAL:
      return "server";
    default:
      return "network";
  }
}

export class HuginnUrlError extends Error {
  constructor() {
    super("Huginn URL must start with http://, https://, ws:// or wss://");
    this.name = "HuginnUrlError";
  }
}

/** `https://host[/base]` → `wss://host[/base]/v1/listen?…`. The key never goes in the URL. */
export function buildListenUrl(baseUrl: string, register: HuginnRegister): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  const match = /^(https?|wss?):\/\/(.+)$/i.exec(trimmed);
  if (!match) {
    throw new HuginnUrlError();
  }
  const scheme = match[1].toLowerCase();
  const wsScheme = scheme === "https" || scheme === "wss" ? "wss" : "ws";
  const query = new URLSearchParams({
    encoding: "linear16",
    sample_rate: String(HUGINN_SAMPLE_RATE),
    channels: "1",
    interim_results: "true",
    model: register,
  });
  return `${wsScheme}://${match[2]}/v1/listen?${query.toString()}`;
}

export function isValidHuginnUrl(baseUrl: string): boolean {
  try {
    buildListenUrl(baseUrl, "pl");
    return true;
  } catch (error) {
    if (error instanceof HuginnUrlError) return false;
    throw error;
  }
}

const ResultsSchema = z.object({
  type: z.literal("Results"),
  is_final: z.boolean(),
  start: z.number(),
  duration: z.number(),
  from_finalize: z.boolean().optional(),
  channel: z.object({
    alternatives: z.array(z.object({ transcript: z.string() })).min(1),
  }),
});

const MetadataSchema = z.object({
  type: z.literal("Metadata"),
  duration: z.number().optional(),
});

const ErrorSchema = z.object({
  type: z.literal("Error"),
  description: z.string().optional(),
});

const RewriteSchema = z.object({
  type: z.literal("Huginn.Rewrite"),
  register: z.string(),
  transcript: z.string(),
});

const RewriteFailedSchema = z.object({
  type: z.literal("Huginn.RewriteFailed"),
  register: z.string(),
  message: z.string(),
  retryable: z.boolean(),
  transcript: z.string().optional(),
});

// Replies to `Configure`. Older servers send none. A failure is not fatal: the stream goes on
// without the keyterms, so transcript assembly ignores both.
const ConfigureSuccessSchema = z.object({ type: z.literal("ConfigureSuccess") });

const ConfigureFailureSchema = z.object({
  type: z.literal("ConfigureFailure"),
  description: z.string().optional(),
});

const ServerMessageSchema = z.discriminatedUnion("type", [
  ResultsSchema,
  MetadataSchema,
  ErrorSchema,
  RewriteSchema,
  RewriteFailedSchema,
  ConfigureSuccessSchema,
  ConfigureFailureSchema,
]);

export type ServerMessage = z.infer<typeof ServerMessageSchema>;
export type ResultsMessage = z.infer<typeof ResultsSchema>;

/** A text frame → a known message, or null (unknown type, bad JSON, binary). */
export function parseServerMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string") {
    return null;
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(data);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  const result = ServerMessageSchema.safeParse(decoded);
  return result.success ? result.data : null;
}

export const KEEP_ALIVE = JSON.stringify({ type: "KeepAlive" });
export const FINALIZE = JSON.stringify({ type: "Finalize" });
export const CLOSE_STREAM = JSON.stringify({ type: "CloseStream" });

/**
 * The one pre-audio frame with the session keyterms (EXP-05). Keyterms never go in the URL: a
 * URL can reach proxy and server access logs.
 */
export function buildConfigureFrame(keyterms: readonly string[]): string {
  return JSON.stringify({ type: "Configure", keyterms });
}

/** The part of a WebSocket that the client uses. RN `WebSocket` and the fakes in tests fit it. */
export interface ListenSocket {
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

/** Events of one socket. RN and browsers follow an `error` with a close (1006). */
export interface ListenSocketHandlers {
  onOpen(): void;
  onMessage(data: unknown): void;
  onClose(code: number, reason: string): void;
}

export interface ListenSocketRequest {
  url: string;
  apiKey: string;
}

export type ListenSocketFactory = (
  request: ListenSocketRequest,
  handlers: ListenSocketHandlers,
) => ListenSocket;
