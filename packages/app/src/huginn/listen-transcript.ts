// The text of one `/v1/listen` stream. Finals are kept by audio start (a final replaces the
// interim of its span); one interim at a time is the live preview and replaces the one before.

export interface ListenFinal {
  start: number;
  duration: number;
  text: string;
}

export interface ListenTranscript {
  finals: readonly ListenFinal[];
  interim: string;
}

export interface ListenResultsUpdate {
  isFinal: boolean;
  start: number;
  duration: number;
  text: string;
}

export const EMPTY_LISTEN_TRANSCRIPT: ListenTranscript = { finals: [], interim: "" };

export function applyListenResults(
  transcript: ListenTranscript,
  update: ListenResultsUpdate,
): ListenTranscript {
  if (!update.isFinal) {
    return { finals: transcript.finals, interim: update.text.trim() };
  }
  const final: ListenFinal = {
    start: update.start,
    duration: update.duration,
    text: update.text.trim(),
  };
  // A final for a start already kept (a replay after a reconnect) replaces it.
  const others = transcript.finals.filter((item) => item.start !== final.start);
  const finals = [...others, final].sort((a, b) => a.start - b.start);
  return { finals, interim: "" };
}

export function committedText(transcript: ListenTranscript): string {
  return transcript.finals
    .map((item) => item.text)
    .filter((text) => text.length > 0)
    .join(" ");
}

/** All text received so far: finals, then the open interim. */
export function receivedText(transcript: ListenTranscript): string {
  const committed = committedText(transcript);
  if (!transcript.interim) return committed;
  return committed ? `${committed} ${transcript.interim}` : transcript.interim;
}

export function hasReceivedText(transcript: ListenTranscript): boolean {
  return receivedText(transcript).length > 0;
}
