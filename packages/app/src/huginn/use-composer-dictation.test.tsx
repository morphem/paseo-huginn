/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSocketFactory, results, type FakeSocketFactory } from "./fakes";
import { CONNECT_TIMEOUT_MS } from "./listen-client";

const mockPlatform = vi.hoisted(() => ({ isNative: true }));

const mockAudio = vi.hoisted(() => ({
  start: vi.fn<() => Promise<void>>(),
  stop: vi.fn<() => Promise<void>>(),
}));

const mockKeepAwake = vi.hoisted(() => ({
  activateKeepAwakeAsync: vi.fn<() => Promise<void>>(),
  deactivateKeepAwake: vi.fn<() => Promise<void>>(),
}));

const mockKeyStore = vi.hoisted(() => ({
  loadHuginnApiKey: vi.fn<() => Promise<string | null>>(),
}));

const mockToast = vi.hoisted(() => ({
  show: vi.fn(),
  error: vi.fn(),
}));

const mockStock = vi.hoisted(() => ({
  isRecording: false,
  isRecordingActive: vi.fn(() => false),
  isProcessing: false,
  partialTranscript: "",
  volume: 0,
  duration: 0,
  error: null as string | null,
  startError: null,
  clearStartError: vi.fn(),
  status: "idle" as const,
  startDictation: vi.fn<() => Promise<void>>(),
  cancelDictation: vi.fn<() => Promise<void>>(),
  confirmDictation: vi.fn<() => Promise<void>>(),
  retryFailedDictation: vi.fn<() => Promise<void>>(),
  discardFailedDictation: vi.fn(),
  reset: vi.fn(),
}));

const mockStockOptions = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));

let socketFactory: FakeSocketFactory = createFakeSocketFactory();

vi.mock("@/constants/platform", () => ({
  get isNative() {
    return mockPlatform.isNative;
  },
}));

vi.mock("@/contexts/toast-context", () => ({
  useToast: () => mockToast,
}));

vi.mock("@/hooks/use-dictation", () => ({
  useDictation: (options: Record<string, unknown>) => {
    mockStockOptions.last = options;
    return mockStock;
  },
}));

vi.mock("@/hooks/use-dictation-audio-source", () => ({
  useDictationAudioSource: () => ({
    start: mockAudio.start,
    stop: mockAudio.stop,
    volume: 0,
    isPaused: false,
  }),
}));

vi.mock("expo-keep-awake", () => mockKeepAwake);

vi.mock("./key-store", () => mockKeyStore);

vi.mock("./socket", () => ({
  openListenSocket: (
    request: Parameters<FakeSocketFactory>[0],
    handlers: Parameters<FakeSocketFactory>[1],
  ) => socketFactory(request, handlers),
}));

vi.mock("./strings", () => ({
  useHuginnT: () => (key: string) => key,
}));

import { DEFAULT_HUGINN_SETTINGS, useHuginnSettingsStore } from "./settings";
import { resolveUnavailableMessageKey, useComposerDictation } from "./use-composer-dictation";

describe("resolveUnavailableMessageKey", () => {
  it.each([
    ["no-key", "notice.fallback.noKey", "notice.unavailable.noKey"],
    ["network", "notice.fallback.network", "notice.unavailable.network"],
    ["timeout", "notice.fallback.timeout", "notice.unavailable.timeout"],
    ["unauthorized", "notice.fallback.unauthorized", "notice.unavailable.unauthorized"],
    ["needs-gpu", "notice.fallback.needsGpu", "notice.unavailable.needsGpu"],
    ["bad-request", "notice.fallback.badRequest", "notice.unavailable.badRequest"],
    ["server", "notice.fallback.server", "notice.unavailable.server"],
    ["session-limit", "notice.fallback.server", "notice.unavailable.server"],
  ] as const)("maps %s to %s (fallback on) and %s (fallback off)", (kind, onKey, offKey) => {
    const failure = kind === "no-key" ? "no-key" : { kind, hadText: false };
    expect(resolveUnavailableMessageKey(failure, true)).toBe(onKey);
    expect(resolveUnavailableMessageKey(failure, false)).toBe(offKey);
  });
});

describe("useComposerDictation", () => {
  beforeEach(() => {
    mockPlatform.isNative = true;
    socketFactory = createFakeSocketFactory();
    useHuginnSettingsStore.setState({ ...DEFAULT_HUGINN_SETTINGS, enabled: true });
    mockAudio.start.mockReset().mockResolvedValue(undefined);
    mockAudio.stop.mockReset().mockResolvedValue(undefined);
    mockKeepAwake.activateKeepAwakeAsync.mockReset().mockResolvedValue(undefined);
    mockKeepAwake.deactivateKeepAwake.mockReset().mockResolvedValue(undefined);
    mockKeyStore.loadHuginnApiKey.mockReset().mockResolvedValue("secret-huginn-key");
    mockToast.show.mockReset();
    mockToast.error.mockReset();
    mockStock.startDictation.mockReset().mockResolvedValue(undefined);
    mockStock.isRecordingActive.mockReset().mockReturnValue(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("defaults fallbackToStock to true", () => {
    expect(DEFAULT_HUGINN_SETTINGS.fallbackToStock).toBe(true);
  });

  it.each([
    ["4503 GPU refusal", 4503, "notice.fallback.needsGpu"],
    ["4401 bad key", 4401, "notice.fallback.unauthorized"],
    ["1006 network drop", 1006, "notice.fallback.network"],
    ["1011 server error", 1011, "notice.fallback.server"],
  ] as const)(
    "falls back automatically to stock dictation on %s before any text arrives",
    async (_label, closeCode, expectedNotice) => {
      const onError = vi.fn();
      const { result } = renderHook(() =>
        useComposerDictation({
          client: null,
          onTranscript: vi.fn(),
          onError,
        }),
      );

      await act(async () => {
        await result.current.startDictation();
      });

      await act(async () => {
        socketFactory.last().serverClose(closeCode);
        await Promise.resolve();
      });

      expect(mockToast.show).toHaveBeenCalledWith(expectedNotice, { variant: "warning" });
      expect(mockStock.startDictation).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    },
  );

  it("falls back automatically to stock dictation on connect timeout before any text arrives", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useComposerDictation({
        client: null,
        onTranscript: vi.fn(),
        onError,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    await act(async () => {
      vi.advanceTimersByTime(CONNECT_TIMEOUT_MS);
      await Promise.resolve();
    });

    expect(mockToast.show).toHaveBeenCalledWith("notice.fallback.timeout", { variant: "warning" });
    expect(mockStock.startDictation).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it("falls back automatically to stock dictation when no API key is saved", async () => {
    mockKeyStore.loadHuginnApiKey.mockResolvedValue(null);
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useComposerDictation({
        client: null,
        onTranscript: vi.fn(),
        onError,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    expect(mockToast.show).toHaveBeenCalledWith("notice.fallback.noKey", { variant: "warning" });
    expect(mockStock.startDictation).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([
    [4503, "notice.unavailable.needsGpu"],
    [4401, "notice.unavailable.unauthorized"],
    [1006, "notice.unavailable.network"],
  ] as const)(
    "surfaces the mapped error without falling back when fallbackToStock is off (close %i)",
    async (closeCode, expectedError) => {
      useHuginnSettingsStore.setState({
        ...DEFAULT_HUGINN_SETTINGS,
        enabled: true,
        fallbackToStock: false,
      });
      const onError = vi.fn();
      const { result } = renderHook(() =>
        useComposerDictation({
          client: null,
          onTranscript: vi.fn(),
          onError,
        }),
      );

      await act(async () => {
        await result.current.startDictation();
      });

      await act(async () => {
        socketFactory.last().serverClose(closeCode);
        await Promise.resolve();
      });

      expect(mockStock.startDictation).not.toHaveBeenCalled();
      expect(mockToast.show).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
      expect((onError.mock.calls[0][0] as Error).message).toBe(expectedError);
    },
  );

  it("does not fall back or wipe text on a mid-session failure after text arrived", async () => {
    const onTranscript = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useComposerDictation({
        client: null,
        onTranscript,
        onError,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    act(() => {
      const socket = socketFactory.last();
      socket.serverOpen();
      socket.serverSend(
        results({ text: "Już podyktowane.", isFinal: true, start: 0, duration: 2 }),
      );
      socket.serverFail();
    });

    expect(mockStock.startDictation).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.transcript).toEqual({
      committed: "Już podyktowane.",
      live: "",
      notice: "overlay.connectionLost",
    });

    await act(async () => {
      await result.current.confirmDictation();
    });

    expect(onTranscript).toHaveBeenCalledWith(
      "Już podyktowane.",
      expect.objectContaining({ requestId: expect.any(String) }),
    );
    expect(mockToast.show).toHaveBeenCalledWith("notice.interrupted", { variant: "warning" });
  });

  it("sends the session keyterms to Huginn in a Configure frame", async () => {
    const getContextKeyterms = vi.fn(() => ["Snowflake", "Reltio"]);
    const { result } = renderHook(() =>
      useComposerDictation({
        client: null,
        onTranscript: vi.fn(),
        getContextKeyterms,
        sessionIdentityKey: "server:agent",
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });
    act(() => socketFactory.last().serverOpen());

    expect(getContextKeyterms).toHaveBeenCalledTimes(1);
    expect(socketFactory.last().textSent()[0]).toBe(
      JSON.stringify({ type: "Configure", keyterms: ["Snowflake", "Reltio"] }),
    );
  });

  it("never gives keyterms to stock dictation, also after a fallback", async () => {
    const getContextKeyterms = vi.fn(() => ["Snowflake"]);
    const { result } = renderHook(() =>
      useComposerDictation({
        client: null,
        onTranscript: vi.fn(),
        getContextKeyterms,
        sessionIdentityKey: "server:agent",
      }),
    );
    expect(mockStockOptions.last).not.toHaveProperty("getContextKeyterms");
    expect(mockStockOptions.last).not.toHaveProperty("sessionIdentityKey");

    await act(async () => {
      await result.current.startDictation();
    });
    await act(async () => {
      socketFactory.last().serverClose(4503);
      await Promise.resolve();
    });

    expect(mockStock.startDictation).toHaveBeenCalledTimes(1);
    expect(mockStock.startDictation).toHaveBeenCalledWith();
    expect(mockStockOptions.last).not.toHaveProperty("getContextKeyterms");
  });

  it("does not read keyterms when Huginn is off", async () => {
    useHuginnSettingsStore.setState({ ...DEFAULT_HUGINN_SETTINGS, enabled: false });
    const getContextKeyterms = vi.fn(() => ["Snowflake"]);
    const { result } = renderHook(() =>
      useComposerDictation({ client: null, onTranscript: vi.fn(), getContextKeyterms }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    expect(mockStock.startDictation).toHaveBeenCalledTimes(1);
    expect(getContextKeyterms).not.toHaveBeenCalled();
    expect(socketFactory.sockets).toHaveLength(0);
  });
});
