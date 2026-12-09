#!/usr/bin/env bash
set -euo pipefail

if [ ! -f www/index.html ]; then
  echo "::error::www/index.html nahi mila. Pehle index.html ko www/ folder mein upload karo."
  exit 1
fi

npm install --legacy-peer-deps --no-audit --no-fund

# Optional native plugins (voice + Google login). Install na ho to build chalta rahega.
for p in "@capacitor-community/speech-recognition@latest" "@capacitor-firebase/authentication@^7.0.0"; do
  npm install --legacy-peer-deps --no-audit --no-fund --no-save "$p" || echo "::warning::optional plugin $p install nahi hua, skip"
done

# Shim ko app ke saath bundle karo (repo wali index.html untouched rehti hai)
cp shim/cw-android.js www/cw-android.js
python3 - <<'PY'
import re
p='www/index.html'
s=open(p,encoding='utf-8').read()
tag='<script src="cw-android.js"></script>'
if tag not in s:
    s=re.sub(r'<head([^>]*)>', lambda m: m.group(0)+tag, s, count=1)
open(p,'w',encoding='utf-8').write(s)
PY

rm -rf android
npx cap add android
npx cap sync android

# Manifest permissions
python3 - <<'PY'
p='android/app/src/main/AndroidManifest.xml'
s=open(p,encoding='utf-8').read()
perms='''
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />
'''
if 'RECORD_AUDIO' not in s:
    s=s.replace('<application', perms+'\n    <application',1)
open(p,'w',encoding='utf-8').write(s)
PY

# Google services (Google login ke liye, optional)
if [ -n "${GOOGLE_SERVICES_JSON_B64:-}" ]; then
  echo "$GOOGLE_SERVICES_JSON_B64" | base64 -d > android/app/google-services.json
  echo "google-services.json laga diya"
fi

# Stable signing key (har build ka SHA-1 same rahe)
mkdir -p ~/.android
base64 -d signing/debug.keystore.b64 > ~/.android/debug.keystore

# versionCode = run number
RUN="${GITHUB_RUN_NUMBER:-1}"
sed -i -E "s/versionCode [0-9]+/versionCode ${RUN}/" android/app/build.gradle

cd android
chmod +x gradlew
./gradlew assembleDebug --no-daemon

cp app/build/outputs/apk/debug/app-debug.apk ../Cuwon.apk
echo "--- Signing SHA-1 (Firebase mein add karna) ---"
keytool -list -v -keystore ~/.android/debug.keystore -storepass android 2>/dev/null | grep -E "SHA1|SHA256" || true
