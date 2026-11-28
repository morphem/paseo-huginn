# Build the Paseo Huginn APK

Milestone 0: build the unchanged Paseo app as a standalone release APK that installs next to
the store app.

**Status (2026-11-29): done.** GitHub Actions builds the unsigned APK. This machine signs it.
The keys never go to GitHub. The lab container cannot run the Gradle build itself (see
[Problems](#problems)).

## Flow

1. Push to `huginn` (or push a `v*-huginn*` tag, or start the workflow by hand). The
   workflow `.github/workflows/huginn-apk.yml` runs `scripts/huginn-build-apk.sh --unsigned`
   on `ubuntu-24.04` and uploads the artifact `paseo-huginn-apk-<commit sha>`: the unsigned
   APK and its record. A docs-only push does not start a build. A second job runs the app
   typecheck and the app unit tests (`npm run test --workspace=@getpaseo/app`), as upstream CI does.
2. On this machine:

   ```bash
   scripts/huginn-sign-apk.sh --latest       # or: scripts/huginn-sign-apk.sh <run-id>
   ```

   The script downloads the artifact with `gh`. It refuses to continue when the run did not
   succeed, when the record's revision is not the run's commit, or when the APK SHA-256 is
   not the one in the record. Then it runs `zipalign -P 16 4` and `apksigner sign`, and
   checks the certificate SHA-256 against the fingerprint in this file. It writes
   `artifacts/paseo-huginn-<versionName>-arm64.apk` and the record
   `artifacts/paseo-huginn-<versionCode>-arm64-signed.json` (the CI record plus the run id,
   the unsigned APK hash, the certificate and the signed APK hash). It needs no Gradle and
   little memory.

The upstream workflows are disabled on the fork (`gh workflow disable`, all 12). Their files
stay unchanged, so upstream merges do not conflict.

## What the build makes

| Item           | Value                                                         |
| -------------- | ------------------------------------------------------------- |
| App variant    | `APP_VARIANT=huginn` (`packages/app/app.config.js`)           |
| Application id | `eu.blinkneuron.paseohuginn`                                  |
| Display name   | `Paseo Huginn`                                                |
| Version        | from `packages/app/package.json` (0.18.1, versionCode 18001)  |
| ABIs           | `arm64-v8a` (default); set `HUGINN_ABIS` for more             |
| Output         | `artifacts/paseo-huginn-<versionName>-arm64.apk` (gitignored) |
| Record         | `artifacts/paseo-huginn-<versionCode>-arm64.json`             |

The `huginn` variant has no Firebase files, like a local build of the store variants.

## Build script

```bash
scripts/huginn-build-apk.sh               # signs when the keys exist
scripts/huginn-build-apk.sh --unsigned    # CI mode
```

The script is one-shot and idempotent. CI and a local build use the same script:

1. `npm ci` when `node_modules` is missing or older than `package-lock.json`.
2. `npm run build:app-deps` (the same step as upstream `scripts/build-apk.mjs`; it includes
   `build:client`).
3. `expo prebuild --platform android --clean` with `APP_VARIANT=huginn`.
4. Removes the debug signing from the release build type in the generated
   `android/app/build.gradle`, so Gradle gives `app-release-unsigned.apk`.
5. `./gradlew assembleRelease` (JS bundle embedded by Hermes, no Metro at run time).
6. Signs with `apksigner` when the keys exist. Without the keys the APK stays unsigned.
7. Writes the record: git revision, dirty flag, ABIs, signed flag, SHA-256 of the APK
   (the record model of `~/projects/ulam/release.sh`).

It does not install the APK and does not publish it.

## Toolchain

| Tool        | CI (`ubuntu-24.04`)                      | Lab                                           |
| ----------- | ---------------------------------------- | --------------------------------------------- |
| Node        | 22.20.0 (`.tool-versions`)               | 24.20.0, npm 11.19.0                          |
| JDK         | Temurin 21 (`actions/setup-java`)        | 21.0.12 at `~/tools/jdk21` (the JDK of Ulam)  |
| Android SDK | runner `$ANDROID_HOME`                   | `~/tools/android-sdk`: platform 36, BT 36.0.0 |
| NDK         | 27.1.12297006 (Gradle installs it)       | 27.1.12297006 (Gradle installed it)           |
| Gradle      | 9.3.1 (wrapper), cache by `setup-gradle` | 9.3.1 (wrapper)                               |

Upstream pins JDK 21 in `.tool-versions`. `~/tools/jdk` is JDK 17 (Huginn): do not use it.
Override paths with `PASEO_HUGINN_JDK` and `PASEO_HUGINN_ANDROID_SDK`. The workflow pins all
actions to commit SHAs (the v4 majors that upstream uses).

## Signing

The keys follow the BlinkNeuron convention and stay out of the repo:

```text
~/.android-keys/paseo-huginn/            (0700)
  paseo-huginn-upload.jks                (0600, PKCS12, RSA 4096, alias paseo-huginn-upload)
  keystore.properties                    (0600: storeFile, storePassword, keyAlias, keyPassword)
```

Override the properties path with `PASEO_HUGINN_KEYSTORE_PROPS`.

Certificate: `CN=Krzysztof Prawdzik, OU=Paseo Huginn, O=blinkneuron, L=Warszawa, C=PL`, valid
until 2054-04-15.

SHA-256 fingerprint:

```text
E9:98:EA:39:1B:54:44:AA:97:F7:29:33:B5:BC:E8:A7:31:50:3D:D9:11:A6:F6:7C:32:D1:4A:F7:AC:12:E6:2D
```

## Publishing (not done)

There is no Play app for this package yet, so the script has no `--publish`. To add it, follow
Ulam: add `bundleRelease` to the Gradle step, put the AAB hash in the record, put the service
account beside the keystore (`~/.android-keys/paseo-huginn/play-service-account.json`), and
port `~/projects/ulam/tools/publish.mjs`, which uploads only an AAB whose hash is in the record.

## Build time and result

First run, cold caches: [run 46199140151](https://github.com/morphem/paseo-huginn/actions/runs/46199140151)
on commit `e2f1420`.

| Step                                | Time                             |
| ----------------------------------- | -------------------------------- |
| CI job `apk (unsigned)`             | 20 min 3 s                       |
| CI job `app typecheck + unit tests` | 8 min 3 s                        |
| Whole run (jobs run in parallel)    | 20 min 8 s                       |
| Local `huginn-sign-apk.sh --latest` | 1 min 41 s (mostly the download) |

The signed APK: `eu.blinkneuron.paseohuginn`, label `Paseo Huginn`, versionName 0.18.1,
versionCode 18001, `arm64-v8a`, target SDK 36, 168 MB (160 MiB). The JS bundle is embedded
(`assets/index.android.bundle`, 28 MB). The native libraries are stored uncompressed, so the
APK is large.

## Problems

1. **Gradle is OOM-killed in the lab (the reason for the CI build).** The `lab-krzysztof` cgroup limit is
   8 GiB (`/sys/fs/cgroup/memory.max`). The other sessions in the container (Paseo daemon,
   OpenCode, many Claude Code sessions) hold about 6 GB of anonymous memory, so Gradle has
   about 1.8 GB. Gradle fails with:

   ```text
   Gradle build daemon disappeared unexpectedly (it may have been killed or may have crashed)
   ```

   and `oom_kill` increments in `/sys/fs/cgroup/memory.events`. This happened with the
   upstream setting (`-Xmx4096m`, separate Kotlin daemon) and with a lean setting
   (`-Xmx1536m`, in-process Kotlin, one worker), during the configuration phase. Upstream
   says the release build needs a 4 GiB heap, so the script uses the upstream settings again.
   The full-repo typecheck in the lefthook pre-commit hook is OOM-killed for the same reason.
   Commits skip only that hook command (`LEFTHOOK_EXCLUDE=typecheck git commit ...`); the
   format hook still runs, and CI runs the app typecheck.

2. **Debug signing in the Expo template.** The generated release build type signs with the
   debug key. The script removes that line after prebuild, then signs with `apksigner`.
3. **Old `~/tools/jdk` is JDK 17.** The script uses `~/tools/jdk21`, like Ulam.
4. **Node 20 actions.** GitHub warns that the v4 actions target Node.js 20 and runs them on
   Node.js 24. They work. Move to newer majors when upstream does.
5. **npm 11 warns** that install scripts are "not yet covered by allowScripts". The scripts
   still run (for example the Skia `libs/` are present).
