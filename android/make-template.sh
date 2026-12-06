#!/data/user/0/ai.antigem/files/usr/bin/bash
# Tao template.apk de build project APK:
#   package com.nano.test · ten app test_app
# Dung web shell + classes.dex cua NanoEngine-debug.apk, bo project mau.
set -euo pipefail
cd "$(dirname "$0")"

SRC=../NanoEngine-debug.apk
SDK=./sdk/android.jar
[ -f "$SRC" ] || { echo "Thiếu $SRC (chạy android/build.sh trước)"; exit 1; }
[ -f "$SDK" ] || { echo "Thiếu $SDK (android.jar của Android platform)"; exit 1; }
if [ ! -f debug.keystore ]; then
  keytool -genkeypair -keystore debug.keystore -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=NanoEngine Debug" >/dev/null 2>&1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/src" "$TMP/assets" "$TMP/gen"

unzip -q "$SRC" -d "$TMP/src"
cp -r "$TMP/src/assets/." "$TMP/assets/"
rm -rf "$TMP/assets/sample-projects" "$TMP/assets/bundled-project" "$TMP/assets/template.apk"

# Manifest rieng cua template: doi package + label, activity phai la full class name.
sed -e 's/package="com.nanoengine.app"/package="com.nano.test"/' \
    -e 's/android:label="NanoEngine"/android:label="test_app"/' \
    -e 's/android:name=".MainActivity"/android:name="com.nanoengine.app.MainActivity"/' \
    AndroidManifest.xml > "$TMP/AndroidManifest.xml"

aapt2 link -o "$TMP/base.apk" -I "$SDK" --manifest "$TMP/AndroidManifest.xml" \
  -A "$TMP/assets" --java "$TMP/gen"

cp "$TMP/src/classes.dex" "$TMP/classes.dex"
( cd "$TMP" && cp base.apk unsigned.apk && zip -ujq unsigned.apk classes.dex )
zipalign -f 4 "$TMP/unsigned.apk" "$TMP/aligned.apk"
apksigner sign --ks debug.keystore --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out template.apk "$TMP/aligned.apk"

echo "Đã tạo: $(pwd)/template.apk ($(du -h template.apk | cut -f1))"
