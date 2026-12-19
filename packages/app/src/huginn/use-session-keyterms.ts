import { useCallback } from "react";
import { useSessionStore } from "@/stores/session-store";
import { sessionKeytermsFromStream } from "./session-keyterms";
import { useHuginnSettingsStore } from "./settings";

export interface HuginnSessionContext {
  getContextKeyterms?: () => readonly string[];
  sessionIdentityKey?: string;
}

/**
 * The composer's Huginn context for one conversation. The getter reads the store only when it is
 * called (on the microphone press), and only the in-memory stream: a cold conversation gives no
 * terms. Without the dynamic vocabulary setting there is no getter.
 */
export function useHuginnSessionContext(
  serverId: string | undefined,
  agentId: string | undefined,
): HuginnSessionContext {
  const dynamicVocab = useHuginnSettingsStore((state) => state.dynamicVocab);
  const getContextKeyterms = useCallback((): readonly string[] => {
    if (!serverId || !agentId) return [];
    const session = useSessionStore.getState().sessions[serverId];
    if (!session) return [];
    return sessionKeytermsFromStream(
      session.agentStreamTail.get(agentId),
      session.agentStreamHead.get(agentId),
    );
  }, [agentId, serverId]);
  const sessionIdentityKey = `${serverId ?? ""}:${agentId ?? ""}`;
  return dynamicVocab ? { getContextKeyterms, sessionIdentityKey } : { sessionIdentityKey };
}
