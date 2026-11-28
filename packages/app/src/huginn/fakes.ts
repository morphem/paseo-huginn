import type { ListenSocket, ListenSocketHandlers, ListenSocketRequest } from "./listen-protocol";

/** A `/v1/listen` socket for tests: records what the client sends, lets the test drive events. */
export interface FakeListenSocket extends ListenSocket {
  request: ListenSocketRequest;
  sent: (string | ArrayBuffer)[];
  closedByClient: { code?: number; reason?: string } | null;
  serverOpen(): void;
  serverSend(message: object): void;
  serverClose(code: number, reason?: string): void;
  /** What RN does on a network failure: `error`, then close 1006. */
  serverFail(): void;
  textSent(): string[];
  binarySent(): Uint8Array[];
}

export function createFakeListenSocket(
  request: ListenSocketRequest,
  handlers: ListenSocketHandlers,
): FakeListenSocket {
  const socket: FakeListenSocket = {
    request,
    sent: [],
    closedByClient: null,
    send(data) {
      socket.sent.push(data);
    },
    close(code, reason) {
      socket.closedByClient = { code, reason };
    },
    serverOpen() {
      handlers.onOpen();
    },
    serverSend(message) {
      handlers.onMessage(JSON.stringify(message));
    },
    serverClose(code, reason = "") {
      handlers.onClose(code, reason);
    },
    serverFail() {
      handlers.onClose(1006, "Failed to connect");
    },
    textSent() {
      return socket.sent.filter((item): item is string => typeof item === "string");
    },
    binarySent() {
      return socket.sent
        .filter((item): item is ArrayBuffer => typeof item !== "string")
        .map((item) => new Uint8Array(item));
    },
  };
  return socket;
}

export interface FakeSocketFactory {
  (request: ListenSocketRequest, handlers: ListenSocketHandlers): FakeListenSocket;
  sockets: FakeListenSocket[];
  last(): FakeListenSocket;
}

export function createFakeSocketFactory(): FakeSocketFactory {
  const sockets: FakeListenSocket[] = [];
  function factory(request: ListenSocketRequest, handlers: ListenSocketHandlers): FakeListenSocket {
    const socket = createFakeListenSocket(request, handlers);
    sockets.push(socket);
    return socket;
  }
  factory.sockets = sockets;
  factory.last = () => {
    const socket = sockets.at(-1);
    if (!socket) throw new Error("No socket was opened");
    return socket;
  };
  return factory;
}

export function results(input: {
  text: string;
  isFinal: boolean;
  start: number;
  duration: number;
  fromFinalize?: boolean;
}): object {
  return {
    type: "Results",
    channel_index: [0, 1],
    start: input.start,
    duration: input.duration,
    is_final: input.isFinal,
    speech_final: input.isFinal,
    from_finalize: input.fromFinalize ?? false,
    channel: { alternatives: [{ transcript: input.text, confidence: 1, words: [] }] },
  };
}

export const METADATA = { type: "Metadata", request_id: "r1", duration: 1, channels: 1 };
