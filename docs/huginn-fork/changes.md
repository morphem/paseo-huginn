# Fork diff inventory

This file lists every upstream file that the fork changes, with the size of the change. Use it to
estimate the cost of an upstream merge. Fork-only files (new files) are listed at the end; they do
not conflict with upstream.

Update this file in the same commit as the change. Line counts are `git diff --numstat v0.18.1`
(added / removed) for the file.

## Upstream files changed

| File                                                 | + / −  | Milestone | What changed                                                          |
| ---------------------------------------------------- | ------ | --------- | --------------------------------------------------------------------- |
| `packages/app/app.config.js`                         | 5 / 0  | build     | The `huginn` app variant (application id, name).                      |
| `packages/app/src/components/dictation-controls.tsx` | 8 / 1  | M0        | `DictationOverlay` takes `liveTranscript` and renders the panel.      |
| `packages/app/src/composer/input/input.tsx`          | 11 / 1 | M0        | The overlay gets the dictation transcript (was `_dictationPartial…`). |

Total upstream lines: 24 added, 2 removed, in 3 files.

## Fork-only files

- `.claude/rules/huginn-fork.md`, `.github/workflows/huginn-apk.yml`, `docs/huginn-fork/*`,
  `scripts/huginn-build-apk.sh`, `scripts/huginn-sign-apk.sh`.
- `packages/app/src/huginn/` — all app code of the fork:
  - `strings.ts` — English and Polish strings in the `huginn` key tree of the app's i18next.
  - `transcript.ts` — the overlay transcript shape and its tail; `transcript-panel.tsx` renders it.

## Merge risk

- `input.tsx` changes often upstream (2641 lines at v0.18.1). The fork edits only the import, the
  hook result, and the props of `MessageInputOverlay`.
- `dictation-controls.tsx`: one prop and one line of JSX in `DictationOverlay`.
