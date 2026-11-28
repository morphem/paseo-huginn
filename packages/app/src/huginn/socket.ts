import { Platform } from "react-native";
import type { ListenSocket, ListenSocketHandlers, ListenSocketRequest } from "./listen-protocol";

interface NativeSocketOptions {
  headers: Record<string, string>;
}

// RN's WebSocket takes a third `options` argument with headers. The DOM type in scope does not
// declare it; a constructor with fewer parameters is assignable to this wider signature.
const NativeWebSocket: new (
  url: string,
  protocols: undefined,
  options: NativeSocketOptions,
) => WebSocket = WebSocket;

/**
 * Opens a `/v1/listen` socket. Native sends the key in `Authorization: Token <key>`. A browser
 * cannot set headers, so web sends it as the `token, <key>` subprotocol (Huginn accepts both).
 */
export function openListenSocket(
  { url, apiKey }: ListenSocketRequest,
  handlers: ListenSocketHandlers,
): ListenSocket {
  const ws =
    Platform.OS === "web"
      ? new WebSocket(url, ["token", apiKey])
      : new NativeWebSocket(url, undefined, { headers: { Authorization: `Token ${apiKey}` } });
  ws.addEventListener("open", () => handlers.onOpen());
  ws.addEventListener("message", (event) => handlers.onMessage(event.data));
  ws.addEventListener("close", (event) => handlers.onClose(event.code, event.reason));
  return {
    send: (data) => ws.send(data),
    close: (code, reason) => ws.close(code, reason),
  };
}
