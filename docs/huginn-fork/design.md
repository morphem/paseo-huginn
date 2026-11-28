# Huginn live dictation in the Paseo app — design

Status: proposal, 2026-11-28. Base: `huginn` branch at `v0.18.1`. Huginn server v1.155.0.
Scope: two repos. Huginn (`~/projects/huginn`) gets a new streaming STT endpoint that speaks a
documented standard; this fork's app speaks that standard. `/api/dictate` stays as it is.
Paths are relative to this repo unless they start with `huginn/`, `tests/`, `docs/` of Huginn or
`mobile/` (those are in `~/projects/huginn`).

## 1. Goal

The composer microphone shows the text **while the owner speaks**, as the Huginn keyboard does.
Dictations of 10–20 minutes must work. Today the app sends PCM to the daemon, the daemon sends 15 s
segments to the batch bridge `~/tools/huginn-stt-bridge` (OpenAI-compatible, model `pl-plus`), and
the app shows nothing until the end: `input.tsx:1636` drops `partialTranscript` as
`_dictationPartialTranscript`.

## 2. Huginn today: `/api/dictate` (facts)

Route `huginn/app.py:2142-2210`, engine `huginn/dictate.py`.

- **URL:** `wss://huginn.prawdzik.eu/api/dictate` (public, SWAG) or `ws://192.168.88.98:8686/...`
  (LAN). No Authelia in front; the API answers 401 without a key (homelab
  `docs/security-audit-2026-10-15.md:66`).
- **Auth:** the API key goes in the first JSON message `hello` (`app.py:2172`, `resolve_user`
  `app.py:205-218`). WebSocket routes do not read `X-API-Key`. A named key maps to one user.
- **In:** `hello {key, phrase_beam?, final_beam?}`; binary 16 kHz mono int16 LE PCM, any frame size;
  `finalize`; `ping`.
- **Out:** `ready`; `partial {text}` (greedy preview of the open phrase, ~1/s, never kept,
  `dictate.py:224-231`); `phrase {id, chunk, text}` (after 300 ms silence, glossary applied,
  `:233-252`); `final {chunk, ids[], text, audio_s}` (a ~12 s chunk decoded like a recorded thought,
  it **replaces** the phrases in `ids`, `:290-298`); `finalized` (`:160-176`); `error`.
- **Close codes:** 4400 bad hello, 4401 bad key, 4503 Whisper on CPU (`app.py:2048-2060`,
  `ear.py:87-100`), 1011 exception.
- **Limits:** `MAX_SESSION_S = 30 min` (`dictate.py:57`); past it every frame returns `error` and
  the socket stays open (`:136-138`). A failed chunk final is only logged (`:278-286`).
- **Registers are outside the socket:** `GET /api/registers`, `POST /api/rewrite {text, register}`
  (`app.py:2460-2482`); `pl` (no model), `pl-plus` (uses the person's profile,
  `translate.py:95,132`), `en`. `MAX_CHARS = 30000` (`translate.py:37`). Errors: 422
  `{detail, retryable, failed}`, 400, 429.

Reference client (Huginn keyboard, native Kotlin in `mobile/android/app/src/main/java/eu/prawdzik/huginn/`):
`DictateClient.kt` holds audio until `ready` (max 30 s, `:77-87`), 20 s connect deadline, ping 20 s,
no reconnect; `HuginnKeyboard.kt:547-557` renders finals + open phrases + partial as composing text;
`pl` commits each final, other registers rewrite at stop (`:600-650`). `SecureStore.kt` keeps URL
(default `https://huginn.prawdzik.eu`) and key in `EncryptedSharedPreferences`. **The phone reaches
Huginn over the public SWAG domain**, also on mobile data; no Tailscale, no LAN IP.

## 3. Paseo app today

- `hooks/use-dictation.ts`: result type `use-dictation.shared.ts:17-34`; audio from
  `useDictationAudioSource` (`:232-247`) → `DictationStreamSender` (base64 chunks, seq/ack over the
  daemon socket). It already exposes `partialTranscript` from `dictation_stream_partial`
  (`:169-189`). Confirm = stop, wait for final, `onTranscript` (`:350-402`).
- Android audio: `use-dictation-audio-source.native.ts` → `audio/native-audio-engine.ts:253-256` →
  `packages/expo-two-way-audio` `AudioEngine.kt:26,322-345,413`: 16 kHz int16 mono,
  `VOICE_COMMUNICATION` + AEC + noise suppressor. This is Huginn's input format already.
- Composer `composer/input/input.tsx`: `useDictation` at `:1632-1655`; daemon STT gate
  `resolveVoiceUnavailableMessage` (`:1608`) and `computeCanStartDictation` (`:1613`); insertion
  `:1581-1598` → `applyDictationTranscript` (`composer/input/state.ts:70-94`, append with a space,
  submit or queue when `autoSend`).
- Edit vs send: overlay Accept (`input.tsx:1724`) and Accept-and-send (`:1729`); shortcut path
  `markTranscriptForSend` (`:1529-1532`); queue vs send from `settings/general/sending-section.tsx`.
- Overlay `components/dictation-controls.tsx:143-260`: meter, timer, paused/failed text. It hides the
  input while it shows (`state.ts:26-34`). It has a `transcriptText` style but no transcript prop.
- Settings: per-host daemon speech settings in `screens/settings/voice/` (providers `local`,
  `openai`, `voice-settings.ts:10-13`). App-local settings use AsyncStorage (`hooks/use-settings/`);
  sections in `screens/settings-screen.tsx:1517-1545`. No secure-store package.
- Daemon reach: `~/.paseo/config.json` has relay **disabled**; the phone reaches the daemon
  (`@getpaseo/cli` 0.17.4, port 6767) over Tailscale (`node304.swordfish-egret.ts.net`).
- Daemon dictation: auto-commit every 15 s (`dictation-stream-manager.ts:20,157`), emits
  `dictation_stream_partial` with joined segment texts (`:290-304`).

## 4. Which streaming standard

**Does Paseo already speak one? No.** The daemon `openai` STT provider is batch: it collects PCM,
writes a 24 kHz WAV and calls `audio.transcriptions.create` per commit
(`server/.../speech/providers/openai/stt.ts:65-72,206-213`). The `local` provider runs sherpa
in-process. "Realtime voice" in Paseo is its own turn-detection + STT + TTS loop, not the OpenAI
Realtime API. The app has no STT client at all. So no standard makes the stock daemon or app show
live text without code. The daemon does have a streaming seam (`StreamingTranscriptionSession`,
`speech/speech-provider.ts:34-50`) and the `openai` npm package, so a future upstream provider is
possible, but no open upstream issue or PR asks for one (search 2026-11-28).

|                               | (a) OpenAI Realtime, transcription                                      | (b) Deepgram live `/v1/listen`                                                               | (c) others                               |
| ----------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Audio                         | base64 in JSON `input_audio_buffer.append`, pcm16 24 kHz                | binary frames, `encoding=linear16&sample_rate=16000`                                         | Google/AWS: gRPC or signed event streams |
| Live preview                  | `...transcription.delta` is **append-only**; no way to revise a preview | interim `Results` (`is_final:false`) **replace** the previous interim                        | similar to (b)                           |
| Huginn final replaces phrases | `completed` per item can replace the deltas of that item                | `is_final:true` closes the segment, the client drops its interim                             | —                                        |
| Stop                          | `input_audio_buffer.commit`                                             | `Finalize`, then `CloseStream`                                                               | —                                        |
| Auth                          | `Authorization: Bearer`                                                 | `Authorization: Token` (Bearer for temporary tokens); subprotocol `token,<key>` for browsers | heavy (IAM)                              |
| Clients                       | `openai` SDKs, vLLM / speaches emulate it                               | Deepgram SDKs; Pipecat, LiveKit, Vapi plugins                                                | —                                        |

**Pick (b), the Deepgram live protocol.** Reasons:

1. Huginn's three channels map 1:1: partial and phrase → interim `Results`; chunk final → final
   `Results`. With (a), the revisable partial has no place; live text would wait for each phrase end
   (300 ms pause + decode), and that loses the "while he speaks" effect.
2. Binary 16 kHz PCM: no base64 (+33 %), no 16→24 kHz resample on the phone, no downsample on Huginn.
3. `start`/`duration` on each final give the client the exact audio boundary for a reconnect replay.
4. No stock Paseo client exists for either, so (a) saves no fork code today.

An OpenAI Realtime adapter can come later over the same pipeline (item = chunk, delta = phrase,
`completed` = chunk final) if upstream Paseo adds such a provider. Not in this plan.

## 5. Huginn changes

Endpoint: **`/v1/listen`** (Deepgram path, so a client with a custom base URL works unchanged).

Query (subset, unknown params ignored): `encoding=linear16` (only), `sample_rate=16000` (only;
other rates → close 1008), `channels=1`, `language=pl`, `interim_results=true|false`,
`model=pl|pl-plus|en` (a Huginn register id; default `pl`), `endpointing` ignored (fixed 300 ms).

Auth, in this order: `Authorization: Token <key>`, `Authorization: Bearer <key>`, subprotocol
`token, <key>` (accept echoes `token`). The value is an existing Huginn API key; never in the query
string (logs). Bad or missing key → close 4401 before any audio is read. CPU → `Error` + close 4503
(reuse `_refuse_live_text_on_cpu`).

Message mapping (one `ListenSession` wraps one `dictate.Dictation`):

| Huginn internal         | Sent to the client                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `partial`               | `Results {is_final:false, speech_final:false, start, duration, channel.alternatives[0].transcript = open-chunk phrases + partial}` |
| `phrase`                | same interim `Results`, text without the partial                                                                                   |
| `final`                 | `Results {is_final:true, speech_final:true, start=chunk start s, duration=audio_s, transcript}`                                    |
| finals after `Finalize` | same, plus `from_finalize:true`                                                                                                    |
| `error` (session limit) | finalize, `Metadata`, close 1000 reason `session limit`                                                                            |
| exception               | `Error {description}`, close 1011                                                                                                  |
| client `KeepAlive`      | nothing (Huginn has no idle timeout)                                                                                               |
| client `Finalize`       | `Dictation.finalize()`; the stream stays open                                                                                      |
| client `CloseStream`    | finalize if needed → rewrite (below) → `Metadata {request_id, duration, channels:1}` → close 1000                                  |

Register rewrite (Huginn extension; a standard client ignores unknown types): on `CloseStream` with
`model` other than `pl`, run `translate.rewrite(all final text, register)` inside
`db.use_workspace(db.mind_of(user))` (the `pl-plus` prompt reads the person's profile,
`translate.py:132`; HTTP gets this from `MindMiddleware`, a WebSocket does not), then send
`Huginn.Rewrite {register, transcript, model_name, failed[]}` or
`Huginn.RewriteFailed {register, message, retryable}`. Up to 30,000 chars, chunked as
`/api/rewrite` does. The raw finals were already sent, so a client always has the Polish.

New and changed Huginn files:

- `huginn/listen.py` (new): query/auth parsing, `ListenSession` (event mapping, chunk offsets,
  rewrite at close). Pure, no FastAPI imports, so it is unit-testable.
- `huginn/app.py`: `@app.websocket("/v1/listen")`, ~50 lines, next to `dictate_socket`.
- `tests/test_listen.py` (new): mapping with a fake model (interim replace, final offsets, Finalize
  keeps the stream, CloseStream order), the three auth forms, 4401, 4503, 1008 on a wrong rate,
  session limit, rewrite success / failure / `pl` no call, workspace binding.
- Docs: `docs/streaming-stt.md` (protocol as served), ADR line in `docs/architecture.md` (tech
  choice), `README.md` API list, `CHANGELOG.md`, `CLAUDE.md` "Where we are".

Huginn repo rules this work must follow (`~/projects/huginn/CLAUDE.md`, Conventions + doc map):
English in the repo; SemVer, new feature = minor (`huginn/__init__.py` 1.155.0 → 1.156.0) with a
CHANGELOG entry; update `CLAUDE.md` "Where we are" in the same change; update the owning docs
(`docs/architecture.md` ADR log); full pytest green (1298 now); run `tests/test_harness.py` guards.
**Deploy only with the owner's explicit OK**, through `./run.sh deploy` (checks the work is pushed,
idle-checks the jobs table, no open recording); after a deploy check that the Unraid autostart
wrapper still passes `"$@"`.

## 6. App changes (this fork)

New files in `packages/app/src/huginn/`:

- `huginn-settings.ts` — enabled flag, URL, register (AsyncStorage); key in `expo-secure-store`.
- `listen-client.ts` — Deepgram-protocol WebSocket client (RN `WebSocket` with `headers`
  `Authorization: Token`), close-code mapping, `KeepAlive` every 5 s, replay buffer.
- `listen-transcript.ts` — pure model: finals by `start` + one interim → `committed`, `live`.
- `use-huginn-dictation.ts` — same result type as `UseDictationResult`; reuses
  `useDictationAudioSource` (base64 → bytes → binary frame).
- `use-composer-dictation.ts` — calls both hooks; routes to Huginn when enabled; falls back to stock
  when Huginn fails before any text (4503, 4401, timeout, offline).
- `huginn-settings-section.tsx` — URL, key (masked, "Test connection" = `GET /api/registers`),
  register chips (from `/api/registers`), enable switch, fallback switch.

Edits to upstream files (target under ~40 lines):

1. `composer/input/input.tsx` — `useComposerDictation` instead of `useDictation` (`:1648`); pass
   `partialTranscript` to `MessageInputOverlay` (`:610-678`, `:2332`); skip the daemon STT gate
   while Huginn is active (`:1608`, `:1624`).
2. `components/dictation-controls.tsx` — optional `transcript` prop on `DictationOverlay`, tail in a
   small scroll view (committed normal, live part dimmed).
3. `screens/settings-screen.tsx` — `<HuginnSettingsSection />` in the `chat` case (`:1533`).
4. `packages/app/package.json` (+ lock) — `expo-secure-store`.

Text flow: recording → overlay shows `committed + live`. Accept → `CloseStream` → wait for
`Metadata` or close (timeout 60 s + rewrite time) → insert `Huginn.Rewrite.transcript`, or the Polish
plus a toast on `RewriteFailed`. Insertion reuses `onTranscript` → `applyDictationTranscript`, so
Accept / Accept-and-send keep their stock meaning. Cancel → close, insert nothing.

Long dictations and drops: keep PCM only after the last final boundary (`start + duration`, at most
~25 s ≈ 800 KB, not 38 MB for 20 min). On a drop: keep finals, reopen, replay the kept PCM, continue;
overlay says "reconnecting"; after 3 failures in 60 s keep the text and show `failed` with Retry. At
the 30 min server limit the client reopens a session at once. Keep the screen on while recording
(`expo-keep-awake`, already a dependency; upstream #7919).

## 7. Milestones (each testable on the phone)

- **M0 (app only)** Overlay shows the stock `partialTranscript` (edits 1–2). Check: 1 min dictation
  through the current bridge shows text every ~15 s.
- **H1 (Huginn)** `/v1/listen` with `model=pl`, auth, mapping, tests, docs, 1.156.0. Check with a
  script (`websockets` + a WAV) from the lab, then deploy with the owner's OK.
- **H2 (Huginn)** Register rewrite at `CloseStream`, session limit. Tests; can ship with H1.
- **M1 (app)** Settings section, secure key, Test connection. Check: wrong key → "key rejected".
- **M2 (app, needs H1)** Live dictation `pl`. Check: preview < 2 s after speech, finals replace it,
  Accept inserts the final text.
- **M3 (app, needs H2)** `pl-plus` / `en`. Check: 3 min pl-plus inserts the rewrite; on failure the
  Polish is inserted.
- **M4 (app)** Fallback to stock dictation on 4503 / unreachable. Check: wrong URL still gives text.
- **M5 (both)** 20 min dictation with flight mode on/off twice; no lost or doubled chunk; rollover.

## 8. Settings the user configures

| Setting                      | Default                      | Storage                                |
| ---------------------------- | ---------------------------- | -------------------------------------- |
| Use Huginn for dictation     | off                          | AsyncStorage                           |
| Huginn URL                   | `https://huginn.prawdzik.eu` | AsyncStorage                           |
| Huginn API key               | empty                        | `expo-secure-store` (Android Keystore) |
| Register (`model`)           | `pl`, last choice kept       | AsyncStorage                           |
| Fall back to Paseo dictation | on                           | AsyncStorage                           |

## 9. Comparison kept for the record: daemon provider (B)

A `huginn` provider in `packages/server` would keep the key on the lab, but it needs a fork daemon
instead of npm `@getpaseo/cli`, touches ~10–12 upstream files (speech-types.ts, persisted-config.ts,
speech-runtime.ts, speech-config-resolver.ts, protocol speech rpc-schemas, voice-settings.ts,
provider sheet, dictation-stream-manager.ts, input.tsx, dictation-controls.tsx), adds a hop with a
15 s commit cadence, and collides with #7518 / #9028 / #3690. The app path touches ~4. With the
standard endpoint, B stays possible later as a small Deepgram-protocol daemon provider, upstreamable
because it is not Huginn-specific.

## 10. Risks

- Key on the phone: an unlocked stolen phone reaches the owner's mind (a key is a full user).
  Mitigation: a dedicated named key for Paseo, revocable on the server.
- The Huginn ear model is shared: keyboard and app sessions at the same time queue in the model.
- Deepgram compatibility is a subset; document which params Huginn honours, so a third-party client
  does not assume `endpointing`, `smart_format` or word timings.
- RN WebSocket header support and background capture on Android (#7919) need device tests (M5).
- SWAG must pass WebSocket upgrade for `/v1/listen` (it does for `/api/dictate`; check the location).
- Daemon 0.17.4 vs app 0.18.1: the stock fallback must stay compatible
  (`docs/protocol-compatibility.md`).
- `input.tsx` (2641 lines) changes often upstream; keep the edit at the call site and props.

## 11. Upstream issues and PRs (getpaseo/paseo, 2026-11-28)

- #6739 — 404 (deleted or moved).
- #3015 (issue, open) — dictation drops or repeats text; partly fixed by #7518. Fallback path only.
- #7518 (PR, open) — keep audio during segment transcription; `stt.ts`, manager. Conflicts with B only.
- #10299 (PR, open) — wrap dictation in speech-to-text blocks; `input.tsx`, `state.ts`,
  `voice-page.tsx`, `rpc-schemas.ts`. May conflict with edit 1; useful later.
- #9028, #3690 (PRs) — daemon STT segment fixes. #8329 / #8327 / #8355 (PRs) — retry and empty
  results; touch `use-dictation.ts` and the overlay, may change `UseDictationResult`.
- #7919 (issue) — screen sleep stops capture (M5). #10854 — no dictation in terminal (out of scope).

## 12. Owner decisions (2026-11-28)

The owner accepted all six proposals:

1. The phone holds a new named Huginn key, only for Paseo Huginn, in the Android Keystore.
2. The app uses the public URL `https://huginn.prawdzik.eu` (as the Huginn keyboard does).
3. The default register in the composer is `pl-plus`.
4. The live text shows in the recording overlay, not in the composer field.
5. When Huginn fails before any text arrives, the app falls back to stock Paseo dictation
   automatically and shows a short notice.
6. The Huginn standard is the Deepgram live protocol at `/v1/listen`.
