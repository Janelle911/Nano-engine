#!/data/user/0/ai.antigem/files/usr/bin/bash
# Tao template.apk tu APK goc: chi giu web shell + dex + resources,
# bo project mau va chu ky cu (moi lan build se ky lai).
set -euo pipefail
cd "$(dirname "$0")"

SRC=../NanoEngine-debug.apk
[ -f "$SRC" ] || { echo "Thiếu $SRC (chạy android/build.sh trước)"; exit 1; }
[ -f debug.keystore ] || { echo "Thiếu debug.keystore (chạy android/build.sh trước)"; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/apk"

unzip -q "$SRC" -d "$TMP/apk"
rm -rf "$TMP/apk/assets/sample-projects" "$TMP/apk/assets/bundled-project" "$TMP/apk/META-INF"

( cd "$TMP/apk" && zip -qr "$TMP/unsigned.apk" . )
zipalign -f 4 "$TMP/unsigned.apk" "$TMP/aligned.apk"
apksigner sign --ks debug.keystore --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out template.apk "$TMP/aligned.apk"

echo "Đã tạo: $(pwd)/template.apk ($(du -h template.apk | cut -f1))"
