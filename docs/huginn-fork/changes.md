# Fork diff inventory

This file lists every upstream file that the fork changes, with the size of the change. Use it to
estimate the cost of an upstream merge. Fork-only files (new files) are listed at the end; they do
not conflict with upstream.

Update this file in the same commit as the change. Line counts are `git diff --numstat v0.18.1`
(added / removed) for the file.

## Upstream files changed

| File                                                 | + / −   | Milestone      | What changed                                                                     |
| ---------------------------------------------------- | ------- | -------------- | -------------------------------------------------------------------------------- |
| `packages/app/app.config.js`                         | 14 / 2  | build, release | The `huginn` app variant (application id, name, `0.18.1-huginn.1`, versionCode). |
| `packages/app/src/components/dictation-controls.tsx` | 8 / 1   | M0             | `DictationOverlay` takes `liveTranscript` and renders the panel.                 |
| `packages/app/src/composer/input/input.tsx`          | 19 / 10 | M0, M2         | Use `useComposerDictation`, bypass daemon STT gate for Huginn, show transcript.  |
| `packages/app/src/screens/settings-screen.tsx`       | 2 / 0   | M1             | `<HuginnSettingsSection />` in the Chat settings page.                           |
| `packages/app/package.json`                          | 1 / 0   | M1             | `expo-secure-store` (the API key in the Android Keystore).                       |
| `package-lock.json`                                  | 10 / 0  | M1             | The `expo-secure-store` entry, edited by hand to keep the diff small.            |

Total upstream lines: 54 added, 13 removed, in 6 files.

## Fork-only files

- `.claude/rules/huginn-fork.md`, `.github/workflows/huginn-apk.yml`, `docs/huginn-fork/*`,
  `scripts/huginn-build-apk.sh`, `scripts/huginn-sign-apk.sh`.
- `packages/app/src/huginn/` — all app code of the fork:
  - `strings.ts` — English and Polish strings in the `huginn` key tree of the app's i18next.
  - `transcript.ts` — the overlay transcript shape and its tail; `transcript-panel.tsx` renders it.
  - `listen-protocol.ts` — `/v1/listen` URL, message schemas, close codes, the socket interface;
    `socket.ts` opens the real socket (key in `Authorization: Token`).
  - `connection-test.ts` — "Test connection" (`KeepAlive` + `CloseStream`, read the close code).
  - `settings.ts` — enabled, URL, register, fallbackToStock (AsyncStorage); `key-store.ts` — the
    API key (`expo-secure-store`); `settings-section.tsx` — the settings UI.
  - `resample.ts` — 16 kHz mono int16 PCM conversion; `listen-transcript.ts` — finals and interim
    transcript state; `listen-client.ts` — `/v1/listen` streaming client (including `Huginn.Rewrite`
    and `Huginn.RewriteFailed`).
  - `use-huginn-dictation.ts` — Huginn dictation hook (`expo-keep-awake`, audio capture, live
    overlay transcript); `use-composer-dictation.ts` — routes composer microphone to Huginn or
    stock dictation, with automatic fallback on pre-text failures.
  - `fakes.ts` — a fake `/v1/listen` socket for the unit tests.

## Merge risk

- `input.tsx` changes often upstream (2641 lines at v0.18.1). The fork edits only the import, the
  hook result, and the props of `MessageInputOverlay`.
- `dictation-controls.tsx`: one prop and one line of JSX in `DictationOverlay`.
- `package-lock.json`: an upstream merge that changes the lock conflicts only near the
  `expo-secure-store` lines. To resolve, take upstream's lock and run
  `npm install expo-secure-store@~57.0.4 --workspace=@getpaseo/app`, then keep only that entry.
