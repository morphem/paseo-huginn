import {
  buildListenUrl,
  classifyClose,
  CLOSE_STREAM,
  KEEP_ALIVE,
  type ListenFailureKind,
  type ListenSocketFactory,
} from "./listen-protocol";

export type ConnectionTestResult = "ok" | ListenFailureKind;

export interface ConnectionTestOptions {
  baseUrl: string;
  apiKey: string;
  createSocket: ListenSocketFactory;
  timeoutMs?: number;
}

export const CONNECTION_TEST_TIMEOUT_MS = 15_000;

/**
 * Opens `/v1/listen`, sends `KeepAlive` and `CloseStream`, and reads how the stream ends:
 * close 1000 = the key works and the GPU is up; 4401 = bad key; 4503 = Whisper on the CPU.
 */
export function testHuginnConnection(
  options: ConnectionTestOptions,
): Promise<ConnectionTestResult> {
  const timeoutMs = options.timeoutMs ?? CONNECTION_TEST_TIMEOUT_MS;
  let report: (result: ConnectionTestResult) => void = () => undefined;
  const outcome = new Promise<ConnectionTestResult>((resolve) => {
    report = resolve;
  });
  let sentClose = false;
  let settled = false;
  const settle = (result: ConnectionTestResult) => {
    if (settled) return;
    settled = true;
    clearTimeout(deadline);
    report(result);
  };
  const socket = options.createSocket(
    { url: buildListenUrl(options.baseUrl, "pl"), apiKey: options.apiKey },
    {
      onOpen() {
        if (settled) return;
        socket.send(KEEP_ALIVE);
        socket.send(CLOSE_STREAM);
        sentClose = true;
      },
      onMessage() {},
      onClose(code) {
        settle(classifyClose(code, sentClose) ?? "ok");
      },
    },
  );
  const deadline = setTimeout(() => {
    settle("timeout");
    socket.close();
  }, timeoutMs);
  return outcome;
}
