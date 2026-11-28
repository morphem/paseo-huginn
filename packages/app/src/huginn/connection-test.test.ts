import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testHuginnConnection } from "./connection-test";
import { createFakeSocketFactory } from "./fakes";

const API_KEY = "secret-key-123";

describe("testHuginnConnection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function start() {
    const factory = createFakeSocketFactory();
    const result = testHuginnConnection({
      baseUrl: "https://huginn.example",
      apiKey: API_KEY,
      createSocket: factory,
      timeoutMs: 1000,
    });
    return { socket: factory.last(), result };
  }

  it("sends KeepAlive then CloseStream and reports ok on close 1000", async () => {
    const { socket, result } = start();
    expect(socket.request.apiKey).toBe(API_KEY);
    expect(socket.request.url).not.toContain(API_KEY);
    socket.serverOpen();
    expect(socket.textSent().map((text) => JSON.parse(text).type)).toEqual([
      "KeepAlive",
      "CloseStream",
    ]);
    socket.serverClose(1000, "closed");
    await expect(result).resolves.toBe("ok");
  });

  it.each([
    [4401, "unauthorized"],
    [4503, "needs-gpu"],
    [1011, "server"],
  ] as const)("reports close %i as %s", async (code, expected) => {
    const { socket, result } = start();
    socket.serverOpen();
    socket.serverClose(code);
    await expect(result).resolves.toBe(expected);
  });

  it("reports a network failure", async () => {
    const { socket, result } = start();
    socket.serverFail();
    await expect(result).resolves.toBe("network");
  });

  it("reports a timeout and closes the socket", async () => {
    const { socket, result } = start();
    vi.advanceTimersByTime(1000);
    await expect(result).resolves.toBe("timeout");
    expect(socket.closedByClient).not.toBeNull();
  });
});
