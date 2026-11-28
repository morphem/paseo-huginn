# paseo-huginn — fork rules

This repo is the owner's fork of `getpaseo/paseo`. Read the upstream `CLAUDE.md` for how Paseo
works. This file adds the fork rules. It is the only fork-specific instruction file: keep it here
(upstream has no `.claude/rules/`), so that an upstream merge never conflicts with it.

## Goal

A usable Paseo Android app for the owner, with **live streaming dictation from Huginn** in the
composer microphone: the text shows while he speaks, as in the Huginn keyboard. A second goal is
to measure the cost of keeping a thick fork current with upstream.

## Remotes and branches

- `origin` = `morphem/paseo-huginn`, `upstream` = `getpaseo/paseo`.
- `main` mirrors `upstream/main`. Do not commit fork work to `main`.
- `huginn` holds all fork work. It starts at the release tag `v0.18.1`. Move it forward only by a
  merge of an upstream **release tag** (not `upstream/main`). Write each merge in
  `docs/huginn-fork/merge-log.md`: tag, conflicts, time spent.
- Keep the diff against upstream small and in few files. Put new code in new files where
  possible (for example `packages/app/src/huginn/`), and call it from upstream files with small edits.

## Fixed facts

- Huginn streaming endpoint: WebSocket `/api/dictate` on the Huginn server
  (`~/projects/huginn`, LAN `http://192.168.88.98:8686`). The Huginn keyboard
  (`~/projects/huginn/mobile`) is the reference client for the protocol.
- Android toolchain (shared with the Huginn keyboard): JDK `~/tools/jdk`, SDK
  `~/tools/android-sdk`. No root, no apt.
- The app must install next to the store Paseo app: use a separate Android application id.
- The daemon on `lab-krzysztof` is the npm `@getpaseo/cli`. Keep the app compatible with the
  daemon version in use.
- Secrets (Huginn API key, signing keystore) live in `~/.config/`, never in the repo.

## Language

Code, comments, docs and commits in English (ASD-STE100 style). Talk to the owner in Polish.
