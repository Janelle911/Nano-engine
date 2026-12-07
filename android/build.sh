#!/data/user/0/ai.antigem/files/usr/bin/bash
# Build APK debug cho NanoEngine (không cần Gradle).
set -euo pipefail
cd "$(dirname "$0")"

SDK=./sdk/android.jar
[ -f "$SDK" ] || { echo "Thiếu $SDK (android.jar của Android platform)"; exit 1; }

# Debug keystore: vua de ky APK, vua dong vao assets cho build trong app
if [ ! -f debug.keystore ]; then
  keytool -genkeypair -keystore debug.keystore -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=NanoEngine Debug" >/dev/null 2>&1
fi

OUT=build
APK_OUT=../NanoEngine-debug.apk
rm -rf "$OUT/assets" "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT"/*.apk "$OUT/res.zip" 2>/dev/null || true
mkdir -p "$OUT/assets" "$OUT/gen" "$OUT/classes" "$OUT/dex"

# 1) Web app -> assets (APK chay index.html tu assets qua local server)
cp -r ../index.html ../home.html ../play.html ../css ../js "$OUT/assets/"
cp debug.keystore "$OUT/assets/debug.keystore"
if [ -f template.apk ]; then cp template.apk "$OUT/assets/template.apk"; fi

# Web player runtime (build web trong app): tao bundle tu JS hien tai
if command -v node >/dev/null 2>&1; then
  ( cd .. && node tools/make-web-runtime.mjs >/dev/null )
fi
[ -f ../web-player/runtime.js ] || { echo "Thiếu web-player/runtime.js (cần Node để tạo)"; exit 1; }
mkdir -p "$OUT/assets/web-player"
cp ../web-player/index.html ../web-player/runtime.js ../web-player/runtime-native.js "$OUT/assets/web-player/"

# 1b) Project mau -> assets (lan dau mo app se chep vao bo nho)
for d in ../projects/sample-*/; do
  [ -f "$d/scene.json" ] || continue
  id=$(basename "$d")
  mkdir -p "$OUT/assets/sample-projects/$id"
  cp "$d/scene.json" "$OUT/assets/sample-projects/$id/"
  [ -d "$d/assets" ] && cp -r "$d/assets" "$OUT/assets/sample-projects/$id/"
done

# 2) Resources
aapt2 compile --dir res -o "$OUT/res.zip"
aapt2 link -o "$OUT/base.apk" -I "$SDK" --manifest AndroidManifest.xml -A "$OUT/assets" --java "$OUT/gen" "$OUT/res.zip"

# 3) Java -> class
find src "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
if ! javac -nowarn -source 8 -target 8 -bootclasspath "$SDK" -classpath "$SDK:libs/apksig.jar" -d "$OUT/classes" @"$OUT/sources.txt" 2> "$OUT/javac.log"; then
  cat "$OUT/javac.log"; echo "javac thất bại"; exit 1
fi
for cls in MainActivity LocalServer NativeBridge; do
  [ -f "$OUT/classes/com/nanoengine/app/$cls.class" ] || { echo "Thiếu $cls.class"; exit 1; }
done

# 4) class -> dex
d8 --lib "$SDK" --release --min-api 26 --output "$OUT/dex" $(find "$OUT/classes" -name '*.class') libs/apksig.jar

# 5) ghep dex vao APK
( cd "$OUT" && cp base.apk unsigned.apk && zip -ujq unsigned.apk dex/classes.dex )

# 6) can hang + ky
zipalign -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
apksigner sign --ks debug.keystore --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out "$APK_OUT" "$OUT/aligned.apk"
echo "Đã tạo: $(cd .. && pwd)/NanoEngine-debug.apk ($(du -h "$APK_OUT" | cut -f1))"
