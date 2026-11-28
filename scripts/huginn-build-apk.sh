#!/usr/bin/env bash
# One-shot release-APK builder for the paseo-huginn fork.
#
# Builds a standalone release APK (JS bundle embedded, no Metro) with the `huginn`
# app variant (application id eu.blinkneuron.paseohuginn), so it installs next to
# the store Paseo app. It does not install or publish the APK anywhere.
#
#   scripts/huginn-build-apk.sh                     arm64-v8a only (default)
#   HUGINN_ABIS=armeabi-v7a,arm64-v8a,x86,x86_64 scripts/huginn-build-apk.sh
#   scripts/huginn-build-apk.sh --unsigned          do not sign, even if the keys exist
#                                                   (CI: .github/workflows/huginn-apk.yml)
#
# Signing follows the BlinkNeuron convention: the key lives outside the repo, in
# ~/.android-keys/paseo-huginn/ (keystore.properties: storeFile, storePassword,
# keyAlias, keyPassword). Override the path with PASEO_HUGINN_KEYSTORE_PROPS.
# Without the keys the build still runs and gives an UNSIGNED APK. Sign a CI build
# locally with scripts/huginn-sign-apk.sh.
#
# The script writes a record artifacts/paseo-huginn-<versionCode>-<abis>.json with
# the git revision, the dirty flag and the SHA-256 of the APK.
#
# Expo SDK 57 / RN 0.86 builds with JDK 21 (upstream .tool-versions). ~/tools/jdk is
# JDK 17 for Huginn, so do not point at it. Override with PASEO_HUGINN_JDK.
set -euo pipefail

export JAVA_HOME="${PASEO_HUGINN_JDK:-$HOME/tools/jdk21}"
export ANDROID_HOME="${PASEO_HUGINN_ANDROID_SDK:-$HOME/tools/android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$PATH"
export APP_VARIANT=huginn
ABIS="${HUGINN_ABIS:-arm64-v8a}"
KEY_PROPS="${PASEO_HUGINN_KEYSTORE_PROPS:-$HOME/.android-keys/paseo-huginn/keystore.properties}"
case "${1:-}" in
  "") ;;
  --unsigned) KEY_PROPS="" ;;
  *) echo "Unknown argument: $1 (expected --unsigned)" >&2; exit 1 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/packages/app"
cd "$ROOT"

[ -x "$JAVA_HOME/bin/java" ] || { echo "No JDK at $JAVA_HOME" >&2; exit 1; }
[ -d "$ANDROID_HOME/platforms" ] || { echo "No Android SDK at $ANDROID_HOME" >&2; exit 1; }

REVISION=$(git rev-parse HEAD)
DIRTY_PATHS=$(git status --porcelain | cut -c4-)
DIRTY=0; [ -n "$DIRTY_PATHS" ] && DIRTY=1

echo "==> JDK:         $JAVA_HOME ($(java -version 2>&1 | head -1))"
echo "==> Android SDK: $ANDROID_HOME"
echo "==> ABIs:        $ABIS"
echo "==> Revision:    ${REVISION:0:12}$([ "$DIRTY" = 1 ] && echo ' (DIRTY)')"
START=$(date +%s)

if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  echo "==> npm ci"
  npm ci
fi

echo "==> Build workspace packages the app needs"
npm run build:app-deps

echo "==> Expo prebuild (APP_VARIANT=$APP_VARIANT)"
( cd "$APP" && npx expo prebuild --platform android --clean --no-install --non-interactive )

# The Expo template signs release with the debug key. Remove that line, so that Gradle
# gives an unsigned APK and the fork key (or nothing) signs it below.
GRADLE_FILE="$APP/android/app/build.gradle"
sed -i '/^        release {/,/^        }/{/signingConfig signingConfigs\.debug/d}' "$GRADLE_FILE"
[ "$(grep -c 'signingConfig signingConfigs.debug' "$GRADLE_FILE")" = 1 ] \
  || { echo "Cannot remove the debug signing from the release build type in $GRADLE_FILE" >&2; exit 1; }

echo "==> Gradle assembleRelease"
# Regenerate the JS bundle every time (Gradle does not track env flags).
rm -rf "$APP/android/app/build/generated/assets"
# Gradle needs a 4 GiB heap (upstream docs/android.md). The lab container cannot give it
# that much (8 GiB cgroup shared with other sessions), so the build runs in CI.
( cd "$APP/android" && ./gradlew assembleRelease \
    --no-daemon --max-workers="${PASEO_HUGINN_GRADLE_WORKERS:-2}" -Dorg.gradle.parallel=false \
    -PreactNativeArchitectures="$ABIS" )

UNSIGNED="$APP/android/app/build/outputs/apk/release/app-release-unsigned.apk"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
BADGING="$("$BT/aapt2" dump badging "$UNSIGNED" | head -1)"
VERSION_NAME="$(sed -n "s/.*versionName='\([^']*\)'.*/\1/p" <<<"$BADGING")"
VERSION_CODE="$(sed -n "s/.*versionCode='\([^']*\)'.*/\1/p" <<<"$BADGING")"
SUFFIX=$([ "$ABIS" = "arm64-v8a" ] && echo arm64 || echo "${ABIS//,/-}")
mkdir -p "$ROOT/artifacts"

if [ -n "$KEY_PROPS" ] && [ -f "$KEY_PROPS" ]; then
  prop() { sed -n "s/^$1=//p" "$KEY_PROPS"; }
  OUT="$ROOT/artifacts/paseo-huginn-$VERSION_NAME-$SUFFIX.apk"
  echo "==> Sign with $(prop storeFile) ($BT)"
  STORE_PASS="$(prop storePassword)" KEY_PASS="$(prop keyPassword)" "$BT/apksigner" sign \
    --ks "$(prop storeFile)" --ks-key-alias "$(prop keyAlias)" \
    --ks-pass env:STORE_PASS --key-pass env:KEY_PASS \
    --out "$OUT" "$UNSIGNED"
  rm -f "$OUT.idsig"
  "$BT/apksigner" verify --print-certs "$OUT" | grep -E 'DN|SHA-256'
  SIGNED=1
else
  OUT="$ROOT/artifacts/paseo-huginn-$VERSION_NAME-$SUFFIX-unsigned.apk"
  echo "==> No keys${KEY_PROPS:+ at $KEY_PROPS}: the APK stays UNSIGNED (cannot be installed as is)"
  cp "$UNSIGNED" "$OUT"
  SIGNED=0
fi

RECORD="$ROOT/artifacts/paseo-huginn-$VERSION_CODE-$SUFFIX.json"
REC_CODE="$VERSION_CODE" REC_NAME="$VERSION_NAME" REC_REV="$REVISION" REC_DIRTY="$DIRTY" \
REC_DIRTY_PATHS="$DIRTY_PATHS" REC_ABIS="$ABIS" REC_SIGNED="$SIGNED" REC_APK="$OUT" REC_OUT="$RECORD" \
node -e '
  const { createHash } = require("node:crypto");
  const { readFileSync, writeFileSync } = require("node:fs");
  const e = process.env;
  const rec = {
    applicationId: "eu.blinkneuron.paseohuginn",
    versionCode: Number(e.REC_CODE), versionName: e.REC_NAME, builtAt: new Date().toISOString(),
    revision: e.REC_REV, dirty: e.REC_DIRTY === "1", dirtyPaths: e.REC_DIRTY_PATHS.split("\n").filter(Boolean),
    abis: e.REC_ABIS.split(","), signed: e.REC_SIGNED === "1",
    artifacts: { apk: { file: require("node:path").basename(e.REC_APK), sha256: createHash("sha256").update(readFileSync(e.REC_APK)).digest("hex") } },
  };
  writeFileSync(e.REC_OUT, JSON.stringify(rec, null, 2) + "\n");
'

echo
echo "==> Paseo Huginn $VERSION_NAME (versionCode $VERSION_CODE) in $(( ($(date +%s) - START) / 60 )) min"
echo "    APK:    $OUT"
echo "    Record: $RECORD"
