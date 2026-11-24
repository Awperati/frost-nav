#!/usr/bin/env bash
# TESTING ONLY. Builds an x86_64 APK for the Android emulator that talks to the fake backend (tools/fake-backend) with a fixed test token.
# Usage: scripts/build-test-x86.sh [name]      -> frost-nav-FAKE-BACKEND-x86_64-TEST-ONLY.apk (debug-signed on purpose: it can never update a real install)
# Never publish this file. scripts/release.sh builds without the flag and refuses to finish if the flag is found.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=frost-nav-FAKE-BACKEND-x86_64-TEST-ONLY.apk
export EXPO_PUBLIC_FROSTNAV_TEST_BACKEND="http://10.0.2.2:8798"
export EXPO_PUBLIC_FROSTNAV_TEST_TOKEN="$(node -e "import('./tools/fake-backend/handler.ts').then((m) => console.log(m.TEST_TOKEN))")"
node -e "const fs=require('fs');const j=JSON.parse(fs.readFileSync('app.json','utf8'));j.expo.version='0.0.0-test';j.expo.android={...j.expo.android,versionCode:1};fs.writeFileSync('app.json',JSON.stringify(j,null,2))"
trap 'git checkout app.json' EXIT
npx expo prebuild --platform android --no-install --clean
( cd android && ./gradlew --no-daemon assembleRelease -PreactNativeArchitectures=x86_64 )
cp android/app/build/outputs/apk/release/app-release.apk "$OUT"
node scripts/check-no-test-backend.mjs "$OUT" --expect
sha256sum "$OUT"
