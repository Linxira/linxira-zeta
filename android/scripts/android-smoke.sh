#!/usr/bin/env bash
# Owner-run Android Tier-1 smoke test (WSL + headless emulator).
#
# Verifies native UI clicks, pairing against a local HTTPS host, /resume page
# loading in the WebView, WebView CDP DOM evaluation, screenshot, and logs.
# The debug APK uses src/debug/res/xml/network_security_config.xml to trust the
# generated test CA; release builds stay system-CA-only.
#
# Prerequisites (WSL linxira):
#   - /opt/android-sdk with emulator/platform-tools, AVD zeta-api35 (or set AVD name)
#   - JDK 21 + Android SDK to build android/app/build/outputs/apk/debug/app-debug.apk
#   - openssl, python3, curl, adb reverse not required (uses 10.0.2.2)
# Usage:
#   bash android/scripts/android-smoke.sh
# Optional env: ANDROID_SDK_ROOT, ANDROID_AVD_HOME, ZETA_ANDROID_AVD,
#               ZETA_ANDROID_APK, ZETA_ANDROID_SMOKE_OUT
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
SDK="${ANDROID_SDK_ROOT:-/opt/android-sdk}"
ADB="$SDK/platform-tools/adb"
EMU="$SDK/emulator/emulator"
export ANDROID_AVD_HOME="${ANDROID_AVD_HOME:-/opt/android-avd}"
AVD="${ZETA_ANDROID_AVD:-zeta-api35}"
APK="${ZETA_ANDROID_APK:-$REPO_ROOT/android/app/build/outputs/apk/debug/app-debug.apk}"
OUT="${ZETA_ANDROID_SMOKE_OUT:-$REPO_ROOT/temp/android-smoke-evidence}"
PORT="${ZETA_ANDROID_SMOKE_PORT:-9445}"
HOST_IP="10.0.2.2"

mkdir -p "$OUT"
rm -f "$OUT/mock.log" "$OUT/mock.out" "$OUT/mock.err" "$OUT/ui-"*.xml "$OUT/cdp.json" "$OUT/cdp-eval.txt" "$OUT/resume.png" "$OUT/logcat-errors.txt" "$OUT/summary.txt"

for tool in "$ADB" "$EMU" python3 openssl curl; do
  if ! command -v "$tool" >/dev/null 2>&1 && [ ! -x "$tool" ]; then
    echo "android-smoke: missing $tool" >&2
    exit 1
  fi
done
if [ ! -f "$APK" ]; then
  echo "android-smoke: missing debug APK: $APK" >&2
  echo "Build it first (JAVA_HOME=/opt/ms-jdk21 ANDROID_HOME=$SDK /opt/gradle-8.9/bin/gradle assembleDebug --offline)." >&2
  exit 1
fi

TMP_PKI="$(mktemp -d /tmp/zeta-android-pki.XXXXXX)"
MOCK_PID=""
EMU_PID=""
cleanup() {
  set +e
  [ -n "$EMU_PID" ] && kill "$EMU_PID" 2>/dev/null
  [ -n "$MOCK_PID" ] && kill "$MOCK_PID" 2>/dev/null
  "$ADB" emu kill >/dev/null 2>&1
  rm -rf "$TMP_PKI"
}
trap cleanup EXIT

# ── PKI ────────────────────────────────────────────────────────────────────
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TMP_PKI/ca.key" -out "$TMP_PKI/ca.pem" \
  -days 2 -subj "/CN=Zeta Android Smoke CA" >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -keyout "$TMP_PKI/server.key" -out "$TMP_PKI/server.csr" \
  -subj "/CN=$HOST_IP" >/dev/null 2>&1
cat > "$TMP_PKI/ext.cnf" <<EOF
subjectAltName=IP:$HOST_IP,IP:127.0.0.1,DNS:localhost
extendedKeyUsage=serverAuth
EOF
openssl x509 -req -in "$TMP_PKI/server.csr" -CA "$TMP_PKI/ca.pem" -CAkey "$TMP_PKI/ca.key" \
  -CAcreateserial -out "$TMP_PKI/server.pem" -days 2 -extfile "$TMP_PKI/ext.cnf" >/dev/null 2>&1
CA_HASH="$(openssl x509 -in "$TMP_PKI/ca.pem" -subject_hash_old -noout)"

# ── Mock HTTPS host ────────────────────────────────────────────────────────
python3 "$SCRIPT_DIR/android-mock-host.py" "$OUT/mock.log" "$TMP_PKI/server.pem" "$TMP_PKI/server.key" "$PORT" \
  >"$OUT/mock.out" 2>"$OUT/mock.err" &
MOCK_PID=$!
mock_ready=0
for _ in $(seq 1 20); do
  if curl -sk --max-time 2 "https://127.0.0.1:$PORT/" >/dev/null 2>&1; then
    mock_ready=1
    break
  fi
  sleep 0.5
done
if [ "$mock_ready" != 1 ]; then
  echo "android-smoke: mock host failed to start" >&2
  cat "$OUT/mock.err" >&2 || true
  exit 1
fi
: > "$OUT/mock.log"

# ── Emulator ───────────────────────────────────────────────────────────────
"$ADB" start-server >/dev/null 2>&1 || true
"$EMU" -avd "$AVD" -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot \
  >"$OUT/emulator.log" 2>&1 &
EMU_PID=$!
"$ADB" wait-for-device
booted=0
for _ in $(seq 1 120); do
  boot="$(timeout 3 "$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  if [ "$boot" = "1" ]; then
    booted=1
    break
  fi
  sleep 1
done
if [ "$booted" != 1 ]; then
  echo "android-smoke: emulator boot timeout" >&2
  exit 1
fi
"$ADB" root >/dev/null 2>&1 || true
sleep 2
"$ADB" wait-for-device
"$ADB" shell setenforce 0 >/dev/null 2>&1 || true
"$ADB" push "$TMP_PKI/ca.pem" "/data/local/tmp/$CA_HASH.0" >/dev/null 2>&1
"$ADB" shell "
  mkdir -p /data/misc/user/0/cacerts-added /data/misc/keychain/cacerts-added
  cp /data/local/tmp/$CA_HASH.0 /data/misc/user/0/cacerts-added/$CA_HASH.0
  cp /data/local/tmp/$CA_HASH.0 /data/misc/keychain/cacerts-added/$CA_HASH.0
  chown -R system:system /data/misc/user/0/cacerts-added /data/misc/keychain/cacerts-added
  chmod 755 /data/misc/user/0/cacerts-added /data/misc/keychain/cacerts-added
  chmod 644 /data/misc/user/0/cacerts-added/$CA_HASH.0 /data/misc/keychain/cacerts-added/$CA_HASH.0
" >/dev/null 2>&1

"$ADB" install -r "$APK" >"$OUT/install.log" 2>&1
"$ADB" shell pm clear com.zeta.android >/dev/null 2>&1 || true
"$ADB" shell am start -n com.zeta.android/.MainActivity >/dev/null 2>&1
sleep 3
"$ADB" shell input keyevent KEYCODE_WAKEUP >/dev/null 2>&1 || true
"$ADB" shell wm dismiss-keyguard >/dev/null 2>&1 || true
sleep 1

# ── UI helpers ─────────────────────────────────────────────────────────────
dump_ui() {
  local target="$1"
  local try
  for try in 1 2 3; do
    if "$ADB" shell uiautomator dump /sdcard/window.xml >/dev/null 2>&1; then
      if "$ADB" shell cat /sdcard/window.xml > "$target" 2>/dev/null && grep -q '<hierarchy' "$target"; then
        return 0
      fi
    fi
    sleep 1
  done
  return 1
}

show_ui() {
  python3 - "$1" <<'PY'
import sys, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: raise SystemExit(0)
for n in root.iter('node'):
    t = n.attrib.get('text', '')
    d = n.attrib.get('content-desc', '')
    b = n.attrib.get('bounds', '')
    if t or d:
        print(repr(t), repr(d), b, 'click=' + n.attrib.get('clickable', ''))
PY
}

tap_label() {
  local xml="$1" label="$2" exact="${3:-0}"
  local coords
  coords="$(python3 - "$xml" "$label" "$exact" <<'PY'
import sys, xml.etree.ElementTree as ET
path, label, exact = sys.argv[1], sys.argv[2], sys.argv[3] == '1'
try: root = ET.parse(path).getroot()
except Exception: raise SystemExit(0)
def match(text):
    text, label_l = text.lower(), label.lower()
    return text == label_l if exact else label_l in text
def center(b):
    nums = [int(x) for x in b.replace('][', ',').strip('[]').split(',')]
    return (nums[0] + nums[2]) // 2, (nums[1] + nums[3]) // 2
for node in root.iter('node'):
    text, desc = node.attrib.get('text', ''), node.attrib.get('content-desc', '')
    if node.attrib.get('clickable') == 'true' and (match(text) or match(desc)):
        print(*center(node.attrib['bounds'])); raise SystemExit(0)
for node in root.iter('node'):
    text, desc = node.attrib.get('text', ''), node.attrib.get('content-desc', '')
    if match(text) or match(desc):
        print(*center(node.attrib['bounds'])); raise SystemExit(0)
PY
)"
  if [ -z "$coords" ]; then
    return 1
  fi
  echo "tap: $label @ $coords"
  "$ADB" shell input tap $coords
  sleep 1
}

dismiss_notification_prompt() {
  local xml="$1"
  if grep -q 'Allow Zeta to send you notifications' "$xml"; then
    tap_label "$xml" "Don’t allow" 0 || tap_label "$xml" "Don't allow" 0 || "$ADB" shell input tap 540 1437
    sleep 1
    return 0
  fi
  return 1
}

# ── Native click: MainActivity -> PairingActivity ──────────────────────────
dump_ui "$OUT/ui-main.xml" || true
show_ui "$OUT/ui-main.xml"
pairing_open=0
for _ in $(seq 1 5); do
  dump_ui "$OUT/window.xml" || true
  if grep -q 'Pair with a Zeta host' "$OUT/window.xml" 2>/dev/null; then
    pairing_open=1
    break
  fi
  tap_label "$OUT/window.xml" "PAIR DEVICE" 1 || true
  sleep 2
done
if [ "$pairing_open" != 1 ]; then
  echo "android-smoke: could not open PairingActivity" >&2
  exit 1
fi
cp "$OUT/window.xml" "$OUT/ui-pairing.xml"
show_ui "$OUT/ui-pairing.xml"

tap_label "$OUT/ui-pairing.xml" "https://" 0 || true
"$ADB" shell input keyevent KEYCODE_MOVE_END
"$ADB" shell input text "$HOST_IP:$PORT"
tap_label "$OUT/ui-pairing.xml" "Pairing code" 0 || true
"$ADB" shell input text "123456"
tap_label "$OUT/ui-pairing.xml" "Workspace ID binding" 0 || true
"$ADB" shell input text "ws-demo"
sleep 1
if "$ADB" shell dumpsys input_method 2>/dev/null | grep -q 'mInputShown=true'; then
  "$ADB" shell input keyevent KEYCODE_BACK >/dev/null 2>&1 || true
  sleep 1
fi
dump_ui "$OUT/window.xml" || true
tap_label "$OUT/window.xml" "PAIR" 1 || true
sleep 4

# ── Wait for paired MainActivity and WebView /resume load ──────────────────
wait_main=0
for _ in $(seq 1 15); do
  dump_ui "$OUT/window.xml" || true
  if dismiss_notification_prompt "$OUT/window.xml"; then
    continue
  fi
  top_activity="$("$ADB" shell dumpsys activity activities 2>/dev/null | grep topResumedActivity | head -1 || true)"
  if grep -q 'Zeta · ws-demo' "$OUT/window.xml" 2>/dev/null || printf '%s' "$top_activity" | grep -q 'com.zeta.android/.MainActivity'; then
    wait_main=1
    break
  fi
  sleep 1
done
if [ "$wait_main" != 1 ]; then
  echo "android-smoke: pairing did not reach MainActivity" >&2
  cat "$OUT/mock.log" >&2 || true
  exit 1
fi
show_ui "$OUT/window.xml"

# Open overflow menu -> Resume sessions.
menu_open=0
for _ in $(seq 1 5); do
  dump_ui "$OUT/window.xml" || true
  if dismiss_notification_prompt "$OUT/window.xml"; then
    continue
  fi
  if tap_label "$OUT/window.xml" "⋮" 0; then
    sleep 1
    dump_ui "$OUT/window.xml" || true
    if grep -q 'Resume sessions' "$OUT/window.xml"; then
      menu_open=1
      break
    fi
  fi
  sleep 1
done
if [ "$menu_open" != 1 ]; then
  echo "android-smoke: overflow menu did not open" >&2
  exit 1
fi
tap_label "$OUT/window.xml" "Resume sessions" 0 || true

resume_loaded=0
for _ in $(seq 1 20); do
  sleep 1
  dump_ui "$OUT/window.xml" || true
  if dismiss_notification_prompt "$OUT/window.xml"; then
    continue
  fi
  if grep -q 'GET /resume cookie=pages_session=' "$OUT/mock.log" 2>/dev/null; then
    if grep -q 'RETRY' "$OUT/window.xml" 2>/dev/null || grep -q 'Cannot reach the host' "$OUT/window.xml" 2>/dev/null; then
      tap_label "$OUT/window.xml" "RETRY" 1 || true
      sleep 2
      continue
    fi
    resume_loaded=1
    break
  fi
  if grep -q 'RETRY' "$OUT/window.xml" 2>/dev/null; then
    tap_label "$OUT/window.xml" "RETRY" 1 || true
  fi
done
cp "$OUT/window.xml" "$OUT/ui-final.xml" 2>/dev/null || true
show_ui "$OUT/ui-final.xml" 2>/dev/null || true
if [ "$resume_loaded" != 1 ]; then
  echo "android-smoke: /resume did not load in WebView" >&2
  cat "$OUT/mock.log" >&2 || true
  exit 1
fi

# ── WebView CDP verification ───────────────────────────────────────────────
SOCK="$("$ADB" shell "cat /proc/net/unix | grep -o 'webview_devtools_remote[^ ]*' | sort -u" 2>/dev/null | tr -d '\r' | head -1)"
if [ -z "$SOCK" ]; then
  echo "android-smoke: no WebView devtools socket" >&2
  exit 1
fi
"$ADB" forward --remove-all >/dev/null 2>&1 || true
"$ADB" forward tcp:9222 "localabstract:$SOCK" >/dev/null 2>&1
cdp_ok=0
for _ in $(seq 1 5); do
  curl -sS --max-time 5 http://localhost:9222/json > "$OUT/cdp.json" 2>/dev/null || true
  if python3 "$SCRIPT_DIR/android-cdp-eval.py" 9222 > "$OUT/cdp-eval.txt" 2>"$OUT/cdp-eval.err"; then
    cdp_ok=1
    break
  fi
  sleep 1
done
if [ "$cdp_ok" != 1 ]; then
  echo "android-smoke: CDP evaluation failed" >&2
  cat "$OUT/cdp-eval.err" >&2 || true
  exit 1
fi
cat "$OUT/cdp-eval.txt"

# ── Evidence and assertions ────────────────────────────────────────────────
"$ADB" exec-out screencap -p > "$OUT/resume.png" 2>/dev/null || true
"$ADB" logcat -d -s AndroidRuntime:E chromium:E > "$OUT/logcat-errors.txt" 2>/dev/null || true
grep -q 'POST /api/v1/pair ' "$OUT/mock.log"
grep -q 'GET /api/v1/bootstrap cookie=pages_session=session123' "$OUT/mock.log"
grep -q 'GET /resume cookie=pages_session=session123' "$OUT/mock.log"
grep -q '^/resume|Zeta Android Smoke|.*Resume sessions' "$OUT/cdp-eval.txt"

{
  echo "PASS: Android pairing + /resume WebView CDP smoke"
  echo "avd=$AVD host=https://$HOST_IP:$PORT"
  echo "mock_log=$OUT/mock.log"
  echo "cdp=$OUT/cdp-eval.txt"
  echo "screenshot=$OUT/resume.png"
} | tee "$OUT/summary.txt"
