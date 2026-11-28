#!/usr/bin/env bash
# Sign an unsigned CI build of Paseo Huginn on this machine.
#
#   scripts/huginn-sign-apk.sh --latest     the latest successful Huginn APK run on `huginn`
#   scripts/huginn-sign-apk.sh <run-id>     a given run of .github/workflows/huginn-apk.yml
#
# It downloads the artifact paseo-huginn-apk-<sha> with gh, then refuses to sign unless:
#   - the run is a successful run of the Huginn APK workflow,
#   - the record's revision is the run's commit,
#   - the APK's SHA-256 is the one in the record.
# It aligns the APK with zipalign, signs it with apksigner and the key in
# ~/.android-keys/paseo-huginn/keystore.properties (override: PASEO_HUGINN_KEYSTORE_PROPS),
# checks the certificate against the fingerprint in docs/huginn-fork/build.md, and writes
# artifacts/paseo-huginn-<versionCode>-<abi>-signed.json. It installs nothing.
# Low memory: no Gradle, no Node build.
set -euo pipefail

REPO="${PASEO_HUGINN_REPO:-morphem/paseo-huginn}"
WORKFLOW=huginn-apk.yml
ANDROID_HOME="${PASEO_HUGINN_ANDROID_SDK:-$HOME/tools/android-sdk}"
export JAVA_HOME="${PASEO_HUGINN_JDK:-$HOME/tools/jdk21}"
export PATH="$JAVA_HOME/bin:$PATH"
KEY_PROPS="${PASEO_HUGINN_KEYSTORE_PROPS:-$HOME/.android-keys/paseo-huginn/keystore.properties}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

refuse() { echo "REFUSING: $*" >&2; exit 1; }

case "${1:-}" in
  --latest)
    RUN_ID=$(gh run list -R "$REPO" -w "$WORKFLOW" -b huginn -s success -L 1 --json databaseId --jq '.[0].databaseId')
    [ -n "$RUN_ID" ] || refuse "no successful $WORKFLOW run on huginn"
    ;;
  ''|-*) echo "Usage: $0 <run-id>|--latest" >&2; exit 1 ;;
  *) RUN_ID="$1" ;;
esac

[ -f "$KEY_PROPS" ] || refuse "no keys at $KEY_PROPS"
prop() { sed -n "s/^$1=//p" "$KEY_PROPS"; }
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"

read -r RUN_SHA RUN_STATUS RUN_WORKFLOW < <(gh run view "$RUN_ID" -R "$REPO" \
  --json headSha,conclusion,workflowName --jq '[.headSha, .conclusion, .workflowName] | @tsv')
[ "$RUN_STATUS" = success ] || refuse "run $RUN_ID conclusion is '$RUN_STATUS'"
[ "$RUN_WORKFLOW" = "Huginn APK" ] || refuse "run $RUN_ID is '$RUN_WORKFLOW', not 'Huginn APK'"

DL="$ROOT/artifacts/ci-$RUN_ID"
rm -rf "$DL"; mkdir -p "$DL"
echo "==> Download paseo-huginn-apk-$RUN_SHA (run $RUN_ID)"
gh run download "$RUN_ID" -R "$REPO" -n "paseo-huginn-apk-$RUN_SHA" -D "$DL"

shopt -s nullglob
RECORDS=("$DL"/paseo-huginn-*.json)
[ "${#RECORDS[@]}" = 1 ] || refuse "expected 1 record in the artifact, found ${#RECORDS[@]}"
RECORD="${RECORDS[0]}"
rec() { node -p "const r = require(process.argv[1]); $1" "$RECORD"; }

[ "$(rec 'r.revision')" = "$RUN_SHA" ] || refuse "record revision $(rec 'r.revision') is not run commit $RUN_SHA"
[ "$(rec 'r.signed')" = false ] || refuse "record says the APK is already signed"
UNSIGNED="$DL/$(rec 'r.artifacts.apk.file')"
[ -f "$UNSIGNED" ] || refuse "APK $(basename "$UNSIGNED") named in the record is not in the artifact"
[ "$(sha256sum "$UNSIGNED" | cut -d' ' -f1)" = "$(rec 'r.artifacts.apk.sha256')" ] \
  || refuse "APK SHA-256 does not match the record"
[ "$(rec 'r.dirty')" = false ] || echo "WARNING: the CI tree was dirty: $(rec 'r.dirtyPaths.join(", ")')"

VERSION_NAME="$(rec 'r.versionName')"
VERSION_CODE="$(rec 'r.versionCode')"
ABIS="$(rec 'r.abis.join(",")')"
SUFFIX=$([ "$ABIS" = "arm64-v8a" ] && echo arm64 || echo "${ABIS//,/-}")
OUT="$ROOT/artifacts/paseo-huginn-$VERSION_NAME-$SUFFIX.apk"
SIGNED_RECORD="$ROOT/artifacts/paseo-huginn-$VERSION_CODE-$SUFFIX-signed.json"

echo "==> zipalign + apksigner ($BT)"
ALIGNED="$DL/aligned.apk"
"$BT/zipalign" -f -P 16 4 "$UNSIGNED" "$ALIGNED"
STORE_PASS="$(prop storePassword)" KEY_PASS="$(prop keyPassword)" "$BT/apksigner" sign \
  --ks "$(prop storeFile)" --ks-key-alias "$(prop keyAlias)" \
  --ks-pass env:STORE_PASS --key-pass env:KEY_PASS \
  --out "$OUT" "$ALIGNED"
rm -f "$OUT.idsig" "$ALIGNED"

echo "==> Verify"
"$BT/zipalign" -c -P 16 4 "$OUT" || refuse "signed APK is not aligned"
CERT="$("$BT/apksigner" verify --print-certs "$OUT")"
GOT="$(sed -n 's/.*certificate SHA-256 digest: //p' <<<"$CERT" | head -1 | tr 'a-f' 'A-F')"
WANT="$(grep -oE '([0-9A-F]{2}:){31}[0-9A-F]{2}' docs/huginn-fork/build.md | head -1 | tr -d ':')"
[ -n "$WANT" ] || refuse "no fingerprint in docs/huginn-fork/build.md"
if [ "$GOT" != "$WANT" ]; then
  rm -f "$OUT"
  refuse "certificate SHA-256 $GOT is not the fingerprint in build.md ($WANT)"
fi
echo "$CERT" | grep -E 'DN|SHA-256'

REC_IN="$RECORD" REC_RUN="$RUN_ID" REC_REPO="$REPO" REC_APK="$OUT" REC_CERT="$GOT" REC_OUT="$SIGNED_RECORD" node -e '
  const { createHash } = require("node:crypto");
  const { readFileSync, writeFileSync } = require("node:fs");
  const path = require("node:path");
  const e = process.env;
  const ci = JSON.parse(readFileSync(e.REC_IN, "utf8"));
  const rec = {
    ...ci,
    signed: true,
    signedAt: new Date().toISOString(),
    ci: { repo: e.REC_REPO, runId: Number(e.REC_RUN), unsignedApk: ci.artifacts.apk },
    certificateSha256: e.REC_CERT,
    artifacts: { apk: { file: path.basename(e.REC_APK), sha256: createHash("sha256").update(readFileSync(e.REC_APK)).digest("hex") } },
  };
  writeFileSync(e.REC_OUT, JSON.stringify(rec, null, 2) + "\n");
'

echo
echo "==> Paseo Huginn $VERSION_NAME (versionCode $VERSION_CODE), commit ${RUN_SHA:0:12}"
echo "    APK:    $OUT ($(du -h "$OUT" | cut -f1))"
echo "    Record: $SIGNED_RECORD"
