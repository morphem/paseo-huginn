/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSocketFactory, METADATA, results } from "./fakes";

const mockAudio = vi.hoisted(() => ({
  onPcmSegment: null as ((pcm16Base64: string) => void) | null,
  onInterruption: null as (() => void) | null,
  start: vi.fn<() => Promise<void>>(),
  stop: vi.fn<() => Promise<void>>(),
}));

const mockKeepAwake = vi.hoisted(() => ({
  activateKeepAwakeAsync: vi.fn<(tag?: string) => Promise<void>>(),
  deactivateKeepAwake: vi.fn<(tag?: string) => Promise<void>>(),
}));

const mockKeyStore = vi.hoisted(() => ({
  loadHuginnApiKey: vi.fn<() => Promise<string | null>>(),
}));

vi.mock("@/hooks/use-dictation-audio-source", () => ({
  useDictationAudioSource: (config: {
    onPcmSegment: (pcm16Base64: string) => void;
    onInterruption?: () => void;
  }) => {
    mockAudio.onPcmSegment = config.onPcmSegment;
    mockAudio.onInterruption = config.onInterruption ?? null;
    return {
      start: mockAudio.start,
      stop: mockAudio.stop,
      volume: 0,
      isPaused: false,
    };
  },
}));

vi.mock("expo-keep-awake", () => mockKeepAwake);

vi.mock("./key-store", () => mockKeyStore);

vi.mock("./strings", () => ({
  useHuginnT: () => (key: string) => key,
}));

import { DEFAULT_HUGINN_SETTINGS, useHuginnSettingsStore } from "./settings";
import { useHuginnDictation } from "./use-huginn-dictation";

describe("useHuginnDictation", () => {
  beforeEach(() => {
    useHuginnSettingsStore.setState({ ...DEFAULT_HUGINN_SETTINGS, enabled: true, register: "pl" });
    mockAudio.onPcmSegment = null;
    mockAudio.onInterruption = null;
    mockAudio.start.mockReset().mockResolvedValue(undefined);
    mockAudio.stop.mockReset().mockResolvedValue(undefined);
    mockKeepAwake.activateKeepAwakeAsync.mockReset().mockResolvedValue(undefined);
    mockKeepAwake.deactivateKeepAwake.mockReset().mockResolvedValue(undefined);
    mockKeyStore.loadHuginnApiKey.mockReset().mockResolvedValue("secret-huginn-key");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("streams PCM audio, shows live transcript, keeps screen awake, and delivers final text", async () => {
    const factory = createFakeSocketFactory();
    const onTranscript = vi.fn();
    const onNotice = vi.fn();
    const onUnavailable = vi.fn();

    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript,
        onNotice,
        onUnavailable,
        createSocket: factory,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    const socket = factory.last();
    expect(result.current.isRecording).toBe(true);
    expect(mockKeepAwake.activateKeepAwakeAsync).toHaveBeenCalledWith("huginn-dictation");

    act(() => {
      socket.serverOpen();
      // Base64 of int16 LE bytes [1, 0, 2, 0]
      mockAudio.onPcmSegment?.(Buffer.from([1, 0, 2, 0]).toString("base64"));
      socket.serverSend(results({ text: "cześć", isFinal: false, start: 0, duration: 1 }));
    });

    expect(socket.binarySent().map((b) => Array.from(b))).toEqual([[1, 0, 2, 0]]);
    expect(result.current.transcript).toEqual({ committed: "", live: "cześć", notice: null });

    act(() => {
      socket.serverSend(results({ text: "Cześć.", isFinal: true, start: 0, duration: 2 }));
    });
    expect(result.current.transcript).toEqual({ committed: "Cześć.", live: "", notice: null });

    let confirmPromise: Promise<void> | undefined;
    act(() => {
      confirmPromise = result.current.confirmDictation();
    });
    await act(async () => {
      await Promise.resolve();
      socket.serverSend(METADATA);
      socket.serverClose(1000, "closed");
      await confirmPromise;
    });

    expect(result.current.isRecording).toBe(false);
    expect(mockKeepAwake.deactivateKeepAwake).toHaveBeenCalledWith("huginn-dictation");
    expect(onTranscript).toHaveBeenCalledWith(
      "Cześć.",
      expect.objectContaining({ requestId: expect.any(String) }),
    );
    expect(onNotice).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it("reports no-key as unavailable without starting audio capture", async () => {
    mockKeyStore.loadHuginnApiKey.mockResolvedValue(null);
    const factory = createFakeSocketFactory();
    const onUnavailable = vi.fn();

    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript: vi.fn(),
        onNotice: vi.fn(),
        onUnavailable,
        createSocket: factory,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    expect(onUnavailable).toHaveBeenCalledWith("no-key");
    expect(mockAudio.start).not.toHaveBeenCalled();
    expect(factory.sockets).toHaveLength(0);
  });

  it("stops audio before reporting failure when no text arrived", async () => {
    const order: string[] = [];
    mockAudio.stop.mockImplementation(async () => {
      order.push("audio.stop");
    });
    const factory = createFakeSocketFactory();
    const onUnavailable = vi.fn(() => {
      order.push("onUnavailable");
    });

    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript: vi.fn(),
        onNotice: vi.fn(),
        onUnavailable,
        createSocket: factory,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    await act(async () => {
      factory.last().serverClose(4503, "live text needs the GPU");
      await Promise.resolve();
    });

    expect(result.current.isRecording).toBe(false);
    expect(onUnavailable).toHaveBeenCalledWith({ kind: "needs-gpu", hadText: false });
    expect(order).toEqual(["audio.stop", "onUnavailable"]);
  });

  it("keeps received text in the overlay on mid-session failure and inserts it on accept", async () => {
    const factory = createFakeSocketFactory();
    const onTranscript = vi.fn();
    const onNotice = vi.fn();
    const onUnavailable = vi.fn();

    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript,
        onNotice,
        onUnavailable,
        createSocket: factory,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    act(() => {
      const socket = factory.last();
      socket.serverOpen();
      socket.serverSend(
        results({ text: "Zachowany tekst.", isFinal: true, start: 0, duration: 3 }),
      );
      socket.serverFail();
    });

    expect(onUnavailable).not.toHaveBeenCalled();
    expect(result.current.isRecording).toBe(true);
    expect(result.current.transcript).toEqual({
      committed: "Zachowany tekst.",
      live: "",
      notice: "overlay.connectionLost",
    });

    await act(async () => {
      await result.current.confirmDictation();
    });

    expect(onTranscript).toHaveBeenCalledWith(
      "Zachowany tekst.",
      expect.objectContaining({ requestId: expect.any(String) }),
    );
    expect(onNotice).toHaveBeenCalledWith("notice.interrupted");
  });

  it("allows a new dictation after cancelling while finishing", async () => {
    const factory = createFakeSocketFactory();
    const onTranscript = vi.fn();

    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript,
        onNotice: vi.fn(),
        onUnavailable: vi.fn(),
        createSocket: factory,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });
    act(() => {
      factory.last().serverOpen();
    });

    let confirmPromise: Promise<void> | undefined;
    act(() => {
      confirmPromise = result.current.confirmDictation();
    });
    await act(async () => {
      await result.current.cancelDictation();
      await confirmPromise;
    });

    expect(onTranscript).not.toHaveBeenCalled();
    expect(result.current.isRecording).toBe(false);

    // Busy flag must be released so another dictation can start.
    await act(async () => {
      await result.current.startDictation();
    });
    expect(result.current.isRecording).toBe(true);
    expect(factory.sockets).toHaveLength(2);
  });

  it("defaults to the pl-plus register and replaces raw finals with Huginn.Rewrite on stop", async () => {
    expect(DEFAULT_HUGINN_SETTINGS.register).toBe("pl-plus");
    useHuginnSettingsStore.setState({ ...DEFAULT_HUGINN_SETTINGS, enabled: true });

    const factory = createFakeSocketFactory();
    const onTranscript = vi.fn();
    const onNotice = vi.fn();

    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript,
        onNotice,
        onUnavailable: vi.fn(),
        createSocket: factory,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    const socket = factory.last();
    expect(socket.request.url).toContain("model=pl-plus");

    act(() => {
      socket.serverOpen();
      socket.serverSend(
        results({ text: "no więc zrobimy to", isFinal: true, start: 0, duration: 3 }),
      );
    });

    let confirmPromise: Promise<void> | undefined;
    act(() => {
      confirmPromise = result.current.confirmDictation();
    });
    await act(async () => {
      await Promise.resolve();
      socket.serverSend({
        type: "Huginn.Rewrite",
        register: "pl-plus",
        transcript: "Zrobimy to.",
      });
      socket.serverSend(METADATA);
      socket.serverClose(1000, "closed");
      await confirmPromise;
    });

    expect(onTranscript).toHaveBeenCalledWith(
      "Zrobimy to.",
      expect.objectContaining({ requestId: expect.any(String) }),
    );
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("inserts the English translation when the en register succeeds", async () => {
    useHuginnSettingsStore.setState({ ...DEFAULT_HUGINN_SETTINGS, enabled: true, register: "en" });

    const factory = createFakeSocketFactory();
    const onTranscript = vi.fn();
    const onNotice = vi.fn();

    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript,
        onNotice,
        onUnavailable: vi.fn(),
        createSocket: factory,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    const socket = factory.last();
    expect(socket.request.url).toContain("model=en");

    act(() => {
      socket.serverOpen();
      socket.serverSend(results({ text: "Wdróż poprawkę.", isFinal: true, start: 0, duration: 2 }));
    });

    let confirmPromise: Promise<void> | undefined;
    act(() => {
      confirmPromise = result.current.confirmDictation();
    });
    await act(async () => {
      await Promise.resolve();
      socket.serverSend({
        type: "Huginn.Rewrite",
        register: "en",
        transcript: "Deploy the fix.",
      });
      socket.serverSend(METADATA);
      socket.serverClose(1000, "closed");
      await confirmPromise;
    });

    expect(onTranscript).toHaveBeenCalledWith(
      "Deploy the fix.",
      expect.objectContaining({ requestId: expect.any(String) }),
    );
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("keeps raw Polish text and shows a notice when Huginn.RewriteFailed arrives", async () => {
    useHuginnSettingsStore.setState({
      ...DEFAULT_HUGINN_SETTINGS,
      enabled: true,
      register: "pl-plus",
    });

    const factory = createFakeSocketFactory();
    const onTranscript = vi.fn();
    const onNotice = vi.fn();

    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript,
        onNotice,
        onUnavailable: vi.fn(),
        createSocket: factory,
      }),
    );

    await act(async () => {
      await result.current.startDictation();
    });

    const socket = factory.last();
    act(() => {
      socket.serverOpen();
      socket.serverSend(
        results({ text: "Surowy polski tekst.", isFinal: true, start: 0, duration: 3 }),
      );
    });

    let confirmPromise: Promise<void> | undefined;
    act(() => {
      confirmPromise = result.current.confirmDictation();
    });
    await act(async () => {
      await Promise.resolve();
      socket.serverSend({
        type: "Huginn.RewriteFailed",
        register: "pl-plus",
        message: "Luna: timeout",
        retryable: true,
        transcript: "Surowy polski tekst.",
      });
      socket.serverSend(METADATA);
      socket.serverClose(1000, "closed");
      await confirmPromise;
    });

    expect(onTranscript).toHaveBeenCalledWith(
      "Surowy polski tekst.",
      expect.objectContaining({ requestId: expect.any(String) }),
    );
    expect(onNotice).toHaveBeenCalledWith("notice.rewriteFailed");
  });

  function renderDictation(
    initial: { getContextKeyterms?: () => readonly string[]; sessionIdentityKey?: string },
    factory = createFakeSocketFactory(),
  ) {
    const onUnavailable = vi.fn();
    const rendered = renderHook(
      (props: { getContextKeyterms?: () => readonly string[]; sessionIdentityKey?: string }) =>
        useHuginnDictation({
          onTranscript: vi.fn(),
          onNotice: vi.fn(),
          onUnavailable,
          createSocket: factory,
          ...props,
        }),
      { initialProps: initial },
    );
    return { ...rendered, factory, onUnavailable };
  }

  it("sends Configure before the audio buffered while connecting", async () => {
    const { result, factory } = renderDictation({
      getContextKeyterms: () => ["Archero 2", "HuiYi"],
      sessionIdentityKey: "s:a",
    });

    await act(async () => {
      await result.current.startDictation();
    });
    const socket = factory.last();
    act(() => {
      mockAudio.onPcmSegment?.(Buffer.from([1, 0, 2, 0]).toString("base64"));
      socket.serverOpen();
    });

    expect(socket.sent[0]).toBe(
      JSON.stringify({ type: "Configure", keyterms: ["Archero 2", "HuiYi"] }),
    );
    expect(socket.sent[1]).toBeInstanceOf(ArrayBuffer);
    expect(socket.request.url).not.toContain("Archero");
  });

  it("sends no Configure frame without a getter or with no terms", async () => {
    for (const getContextKeyterms of [undefined, () => []]) {
      const { result, factory, unmount } = renderDictation({ getContextKeyterms });
      await act(async () => {
        await result.current.startDictation();
      });
      const socket = factory.last();
      act(() => {
        mockAudio.onPcmSegment?.(Buffer.from([1, 0]).toString("base64"));
        socket.serverOpen();
      });
      expect(socket.textSent()).toEqual([]);
      expect(socket.sent).toHaveLength(1);
      unmount();
    }
  });

  it("drops the start when the conversation changes while the key loads", async () => {
    let releaseKey: (key: string) => void = () => undefined;
    mockKeyStore.loadHuginnApiKey.mockReturnValue(
      new Promise<string>((resolve) => {
        releaseKey = resolve;
      }),
    );
    const firstTerms = vi.fn(() => ["Archero 2"]);
    const secondTerms = vi.fn(() => ["Snowflake"]);
    const { result, factory, rerender, onUnavailable } = renderDictation({
      getContextKeyterms: firstTerms,
      sessionIdentityKey: "s:game",
    });

    let start: Promise<void> | undefined;
    act(() => {
      start = result.current.startDictation();
    });
    rerender({ getContextKeyterms: secondTerms, sessionIdentityKey: "s:work" });
    await act(async () => {
      releaseKey("secret-huginn-key");
      await start;
    });

    expect(firstTerms).toHaveBeenCalledTimes(1);
    expect(secondTerms).not.toHaveBeenCalled();
    expect(factory.sockets).toHaveLength(0);
    expect(mockAudio.start).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
    expect(result.current.isRecording).toBe(false);

    // The next press in the new conversation works and uses its own terms.
    mockKeyStore.loadHuginnApiKey.mockResolvedValue("secret-huginn-key");
    await act(async () => {
      await result.current.startDictation();
    });
    act(() => factory.last().serverOpen());
    expect(factory.last().textSent()[0]).toBe(
      JSON.stringify({ type: "Configure", keyterms: ["Snowflake"] }),
    );
  });

  it("keeps the stream going after ConfigureFailure", async () => {
    const onTranscript = vi.fn();
    const factory = createFakeSocketFactory();
    const { result } = renderHook(() =>
      useHuginnDictation({
        onTranscript,
        onNotice: vi.fn(),
        onUnavailable: vi.fn(),
        createSocket: factory,
        getContextKeyterms: () => ["Reltio"],
        sessionIdentityKey: "s:a",
      }),
    );
    await act(async () => {
      await result.current.startDictation();
    });
    const socket = factory.last();
    act(() => {
      socket.serverOpen();
      socket.serverSend({ type: "ConfigureFailure", description: "disabled" });
      socket.serverSend(results({ text: "Reltio.", isFinal: true, start: 0, duration: 1 }));
    });
    expect(result.current.isRecording).toBe(true);
    expect(result.current.transcript).toEqual({ committed: "Reltio.", live: "", notice: null });
  });
});
