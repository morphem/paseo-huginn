# Build the Paseo Huginn APK

Milestone 0: build the unchanged Paseo app as a standalone release APK that installs next to
the store app.

**Status (2026-11-28): blocked.** The lab container cannot give Gradle enough memory. See
[Problems](#problems).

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

## Command

```bash
scripts/huginn-build-apk.sh
```

The script is one-shot and idempotent:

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

| Tool        | Version / path                                                    |
| ----------- | ----------------------------------------------------------------- |
| Node / npm  | 24.20.0 / 11.19.0                                                 |
| JDK         | 21.0.12 at `~/tools/jdk21` (the JDK of Ulam). `~/tools/jdk` is 17 |
| Android SDK | `~/tools/android-sdk`: platform 36, build-tools 36.0.0            |
| NDK         | 27.1.12297006 (Gradle installed it into the shared SDK)           |
| Gradle      | 9.3.1 (wrapper)                                                   |

Upstream pins JDK 21 in `.tool-versions`. Override paths with `PASEO_HUGINN_JDK` and
`PASEO_HUGINN_ANDROID_SDK`.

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

## Build time

Not measured yet: no build completed (see below). The steps before Gradle (`build:app-deps`
and prebuild) take about 1 minute (not timed exactly).

## Problems

1. **Gradle is OOM-killed (open, blocks milestone 0).** The `lab-krzysztof` cgroup limit is
   8 GiB (`/sys/fs/cgroup/memory.max`). The other sessions in the container (Paseo daemon,
   OpenCode, many Claude Code sessions) hold about 6 GB of anonymous memory, so Gradle has
   about 1.8 GB. Gradle fails with:

   ```text
   Gradle build daemon disappeared unexpectedly (it may have been killed or may have crashed)
   ```

   and `oom_kill` increments in `/sys/fs/cgroup/memory.events`. This happened with the
   upstream setting (`-Xmx4096m`, separate Kotlin daemon) and with a lean setting
   (`-Xmx1536m`, in-process Kotlin, one worker), during the configuration phase. The script
   keeps the lean setting as its default (`PASEO_HUGINN_GRADLE_JVMARGS`,
   `PASEO_HUGINN_GRADLE_WORKERS`). Upstream says the release build needs a 4 GiB heap.
   A fix needs more free memory: a higher container limit (Unraid template), fewer running
   sessions during the build, or a build on another machine.

2. **Debug signing in the Expo template.** The generated release build type signs with the
   debug key. The script removes that line after prebuild, then signs with `apksigner`.
3. **Old `~/tools/jdk` is JDK 17.** The script uses `~/tools/jdk21`, like Ulam.
4. **npm 11 warns** that install scripts are "not yet covered by allowScripts". The scripts
   still run (for example the Skia `libs/` are present).
