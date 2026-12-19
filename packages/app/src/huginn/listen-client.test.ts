import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { createFakeSocketFactory, METADATA, results, type FakeListenSocket } from "./fakes";
import {
  CONNECT_TIMEOUT_MS,
  FINISH_TIMEOUT_MS,
  KEEP_ALIVE_MS,
  startListenClient,
  type ListenClientOptions,
} from "./listen-client";
import type { HuginnRegister } from "./listen-protocol";
import { receivedText, type ListenTranscript } from "./listen-transcript";

const API_KEY = "paseo-huginn-secret-0123456789";

function frame(...bytes: number[]): ArrayBuffer {
  return Uint8Array.from(bytes).buffer;
}

function types(socket: FakeListenSocket): string[] {
  return socket.textSent().map((text) => JSON.parse(text).type);
}

let consoleSpies: MockInstance[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
    vi.spyOn(console, method),
  );
});

afterEach(() => {
  // No scenario may write the key to the console.
  const logged = JSON.stringify(consoleSpies.flatMap((spy) => spy.mock.calls));
  expect(logged).not.toContain(API_KEY);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function setup(overrides: Partial<ListenClientOptions> & { register?: HuginnRegister } = {}) {
  const factory = createFakeSocketFactory();
  const transcripts: ListenTranscript[] = [];
  const onFailure = vi.fn();
  const client = startListenClient({
    baseUrl: "https://huginn.example",
    apiKey: API_KEY,
    register: overrides.register ?? "pl",
    createSocket: factory,
    onTranscript: (transcript) => transcripts.push(transcript),
    onFailure,
    ...overrides,
  });
  const socket = factory.last();
  const lastText = () => receivedText(transcripts.at(-1) ?? { finals: [], interim: "" });
  return { client, socket, transcripts, onFailure, lastText, factory };
}

describe("listen client: connect and audio", () => {
  it.each(["pl", "pl-plus", "en"] as const)(
    "opens the %s register URL and passes the key only to the socket factory",
    (register) => {
      const { socket } = setup({ register });
      expect(socket.request.apiKey).toBe(API_KEY);
      expect(socket.request.url).toContain(`model=${register}`);
      expect(socket.request.url).not.toContain(API_KEY);
    },
  );

  it("holds audio until the socket opens, then sends it in order", () => {
    const { client, socket } = setup();
    client.sendAudio(frame(1, 2));
    client.sendAudio(frame(3, 4));
    expect(socket.sent).toEqual([]);
    socket.serverOpen();
    client.sendAudio(frame(5, 6));
    expect(socket.binarySent().map((bytes) => Array.from(bytes))).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
  });

  it("never sends an empty binary frame (Huginn reads it as CloseStream)", () => {
    const { client, socket } = setup();
    socket.serverOpen();
    client.sendAudio(new ArrayBuffer(0));
    expect(socket.sent).toEqual([]);
  });

  it("sends KeepAlive while the stream is open", () => {
    const { socket } = setup();
    socket.serverOpen();
    vi.advanceTimersByTime(KEEP_ALIVE_MS * 2);
    expect(types(socket)).toEqual(["KeepAlive", "KeepAlive"]);
  });
});

describe("listen client: transcript", () => {
  it("replaces the interim and appends finals", () => {
    const { socket, lastText, transcripts } = setup();
    socket.serverOpen();
    socket.serverSend(results({ text: "no więc", isFinal: false, start: 0, duration: 1 }));
    socket.serverSend(results({ text: "No więc dziś", isFinal: false, start: 0, duration: 2 }));
    expect(lastText()).toBe("No więc dziś");
    socket.serverSend(results({ text: "No więc, dziś.", isFinal: true, start: 0, duration: 12 }));
    socket.serverSend(results({ text: "jutro", isFinal: false, start: 12, duration: 1 }));
    expect(lastText()).toBe("No więc, dziś. jutro");
    socket.serverSend(results({ text: "Jutro.", isFinal: true, start: 12, duration: 4 }));
    expect(lastText()).toBe("No więc, dziś. Jutro.");
    expect(transcripts.at(-1)?.interim).toBe("");
  });

  it("ignores unknown messages and Error frames (the close code decides)", () => {
    const { socket, transcripts, onFailure } = setup();
    socket.serverOpen();
    socket.serverSend({ type: "SpeechStarted" });
    socket.serverSend({ type: "Error", description: "boom" });
    expect(transcripts).toEqual([]);
    expect(onFailure).not.toHaveBeenCalled();
  });
});

describe("listen client: stop", () => {
  it("sends Finalize then CloseStream after the audio and stops KeepAlive", async () => {
    const { client, socket } = setup();
    socket.serverOpen();
    client.sendAudio(frame(1, 2));
    const done = client.finish();
    expect(socket.sent.at(0)).toBeInstanceOf(ArrayBuffer);
    expect(types(socket)).toEqual(["Finalize", "CloseStream"]);
    vi.advanceTimersByTime(KEEP_ALIVE_MS * 3);
    expect(types(socket)).toEqual(["Finalize", "CloseStream"]);
    socket.serverSend(results({ text: "Koniec.", isFinal: true, start: 0, duration: 2 }));
    socket.serverSend(METADATA);
    socket.serverClose(1000, "closed");
    await expect(done).resolves.toEqual({ kind: "finals", text: "Koniec." });
  });

  it("sends Finalize and CloseStream on open when stop comes while connecting", async () => {
    const { client, socket } = setup();
    client.sendAudio(frame(9));
    const done = client.finish();
    expect(socket.sent).toEqual([]);
    socket.serverOpen();
    expect(socket.sent.at(0)).toBeInstanceOf(ArrayBuffer);
    expect(types(socket)).toEqual(["Finalize", "CloseStream"]);
    socket.serverClose(1000);
    await expect(done).resolves.toEqual({ kind: "finals", text: "" });
  });

  it.each([
    ["pl-plus", "surowy tekst", "Zredagowany tekst."],
    ["en", "cześć świecie", "Hello world."],
  ] as const)(
    "returns the %s register rewrite when Huginn sends Huginn.Rewrite before Metadata",
    async (register, raw, rewritten) => {
      const { client, socket } = setup({ register });
      socket.serverOpen();
      socket.serverSend(results({ text: raw, isFinal: true, start: 0, duration: 3 }));
      const done = client.finish();
      socket.serverSend({ type: "Huginn.Rewrite", register, transcript: rewritten });
      socket.serverSend(METADATA);
      socket.serverClose(1000);
      await expect(done).resolves.toEqual({ kind: "rewritten", text: rewritten });
    },
  );

  it("keeps raw Polish finals and reports rewrite-failed on Huginn.RewriteFailed", async () => {
    const { client, socket } = setup({ register: "pl-plus" });
    socket.serverOpen();
    socket.serverSend(results({ text: "Pierwsze zdanie.", isFinal: true, start: 0, duration: 3 }));
    socket.serverSend(results({ text: "Drugie zdanie.", isFinal: true, start: 3, duration: 4 }));
    const done = client.finish();
    socket.serverSend({
      type: "Huginn.RewriteFailed",
      register: "pl-plus",
      message: "Luna: timeout",
      retryable: true,
      transcript: "Pierwsze zdanie. Drugie zdanie.",
    });
    socket.serverSend(METADATA);
    socket.serverClose(1000, "closed");
    await expect(done).resolves.toEqual({
      kind: "rewrite-failed",
      text: "Pierwsze zdanie. Drugie zdanie.",
    });
  });

  it("falls back to Huginn.RewriteFailed.transcript if no finals were stored", async () => {
    const { client, socket } = setup({ register: "en" });
    socket.serverOpen();
    const done = client.finish();
    socket.serverSend({
      type: "Huginn.RewriteFailed",
      register: "en",
      message: "HTTP 429",
      retryable: false,
      transcript: "Surowy polski.",
    });
    socket.serverSend(METADATA);
    socket.serverClose(1000, "closed");
    await expect(done).resolves.toEqual({ kind: "rewrite-failed", text: "Surowy polski." });
  });

  it("returns the text so far when the stream drops after CloseStream", async () => {
    const { client, socket } = setup();
    socket.serverOpen();
    socket.serverSend(results({ text: "Część.", isFinal: true, start: 0, duration: 3 }));
    const done = client.finish();
    socket.serverFail();
    await expect(done).resolves.toEqual({
      kind: "interrupted",
      text: "Część.",
      failure: "network",
    });
  });

  it("gives up after the finish timeout and keeps the text so far", async () => {
    const { client, socket } = setup();
    socket.serverOpen();
    socket.serverSend(results({ text: "Zdanie", isFinal: false, start: 0, duration: 3 }));
    const done = client.finish();
    vi.advanceTimersByTime(FINISH_TIMEOUT_MS);
    await expect(done).resolves.toEqual({ kind: "timed-out", text: "Zdanie" });
    expect(socket.closedByClient).not.toBeNull();
  });
});

describe("listen client: failures while recording", () => {
  it.each([
    [4401, "unauthorized"],
    [4503, "needs-gpu"],
    [1008, "bad-request"],
    [1011, "server"],
    [1006, "network"],
  ] as const)("reports close %i before any text as %s", (code, kind) => {
    const { socket, onFailure } = setup();
    socket.serverOpen();
    socket.serverClose(code);
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith({ kind, hadText: false });
  });

  it("reports a network failure before open", () => {
    const { socket, onFailure } = setup();
    socket.serverFail();
    expect(onFailure).toHaveBeenCalledWith({ kind: "network", hadText: false });
  });

  it("reports a connect timeout and closes the socket", () => {
    const { socket, onFailure } = setup();
    vi.advanceTimersByTime(CONNECT_TIMEOUT_MS);
    expect(onFailure).toHaveBeenCalledWith({ kind: "timeout", hadText: false });
    expect(socket.closedByClient).not.toBeNull();
    socket.serverOpen();
    socket.serverClose(1006);
    expect(onFailure).toHaveBeenCalledTimes(1);
  });

  it("keeps the text when the stream drops after text arrived", async () => {
    const { client, socket, onFailure } = setup();
    socket.serverOpen();
    socket.serverSend(results({ text: "Mam tekst", isFinal: false, start: 0, duration: 1 }));
    socket.serverFail();
    expect(onFailure).toHaveBeenCalledWith({ kind: "network", hadText: true });
    await expect(client.finish()).resolves.toEqual({
      kind: "interrupted",
      text: "Mam tekst",
      failure: "network",
    });
  });

  it("treats a close 1000 before stop as the session limit and keeps the rewrite", async () => {
    const { client, socket, onFailure } = setup({ register: "en" });
    socket.serverOpen();
    socket.serverSend(results({ text: "Po polsku.", isFinal: true, start: 0, duration: 1800 }));
    socket.serverSend({ type: "Huginn.Rewrite", register: "en", transcript: "In English." });
    socket.serverSend(METADATA);
    socket.serverClose(1000, "session limit");
    expect(onFailure).toHaveBeenCalledWith({ kind: "session-limit", hadText: true });
    await expect(client.finish()).resolves.toEqual({ kind: "rewritten", text: "In English." });
  });

  it("cancel closes the socket and reports nothing", () => {
    const { client, socket, onFailure } = setup();
    socket.serverOpen();
    client.cancel();
    expect(socket.closedByClient).toEqual({ code: 1000, reason: "cancelled" });
    socket.serverClose(1000);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("cancel while finishing resolves finish as cancelled", async () => {
    const { client, socket, onFailure } = setup();
    socket.serverOpen();
    const done = client.finish();
    client.cancel();
    await expect(done).resolves.toEqual({ kind: "cancelled", text: "" });
    expect(socket.closedByClient).toEqual({ code: 1000, reason: "cancelled" });
    expect(onFailure).not.toHaveBeenCalled();
  });
});

describe("listen client: session keyterms", () => {
  it("sends Configure first on open, before the buffered audio, without waiting", () => {
    const { client, socket } = setup({ keyterms: ["Archero 2", "HuiYi"] });
    client.sendAudio(frame(1, 2));
    expect(socket.sent).toEqual([]);
    socket.serverOpen();
    client.sendAudio(frame(3, 4));
    expect(socket.sent[0]).toBe(
      JSON.stringify({ type: "Configure", keyterms: ["Archero 2", "HuiYi"] }),
    );
    expect(socket.sent.slice(1).map((item) => typeof item)).toEqual(["object", "object"]);
    expect(socket.request.url).not.toContain("Archero");
    expect(socket.request.url).not.toContain("keyterm");
  });

  it.each([undefined, []])("sends no Configure frame for keyterms %j", (keyterms) => {
    const { client, socket } = setup({ keyterms });
    client.sendAudio(frame(1, 2));
    socket.serverOpen();
    vi.advanceTimersByTime(KEEP_ALIVE_MS);
    expect(types(socket)).toEqual(["KeepAlive"]);
    expect(socket.sent[0]).toBeInstanceOf(ArrayBuffer);
  });

  it.each([
    { type: "ConfigureSuccess" },
    { type: "ConfigureFailure", description: "dynamic vocabulary disabled" },
  ])("treats $type as non-fatal", async (reply) => {
    const { client, socket, onFailure, lastText } = setup({ keyterms: ["Reltio"] });
    socket.serverOpen();
    socket.serverSend(reply);
    socket.serverSend(results({ text: "Dane z Reltio.", isFinal: true, start: 0, duration: 1 }));
    expect(lastText()).toBe("Dane z Reltio.");
    const outcome = client.finish();
    socket.serverSend(METADATA);
    socket.serverClose(1000);
    await expect(outcome).resolves.toEqual({ kind: "finals", text: "Dane z Reltio." });
    expect(onFailure).not.toHaveBeenCalled();
  });
});
