#!/usr/bin/env bash
# Build, sign and publish an arm64 release from this PC. Usage: scripts/release.sh 0.1.0
# Needs: keystore in C:/Users/User/Keystores/frost-nav (outside the repo), JAVA_HOME, Android SDK, gh logged in.
set -euo pipefail
V="${1:?version like 0.1.0}"
# a release never talks to the fake backend: drop the test flag even if this shell has it (a .env file is caught by the check below)
unset EXPO_PUBLIC_FROSTNAV_TEST_BACKEND EXPO_PUBLIC_FROSTNAV_TEST_TOKEN
KS=C:/Users/User/Keystores/frost-nav
PW="$(tr -d '\r\n' < "$KS/frost-nav.keystore-password.txt")"
CODE=$(node -e "const [a,b,c]=process.argv[1].split('.').map(Number);console.log(a*10000+b*100+c)" "$V")
node -e "const fs=require('fs');const j=JSON.parse(fs.readFileSync('app.json','utf8'));j.expo.version=process.argv[1];j.expo.android={...j.expo.android,versionCode:Number(process.argv[2])};fs.writeFileSync('app.json',JSON.stringify(j,null,2))" "$V" "$CODE"
npx expo prebuild --platform android --no-install --clean
( cd android && ./gradlew --no-daemon assembleRelease -PreactNativeArchitectures=arm64-v8a \
  -Pandroid.injected.signing.store.file="$KS/frost-nav.jks" -Pandroid.injected.signing.store.password="$PW" \
  -Pandroid.injected.signing.key.alias=frostnav -Pandroid.injected.signing.key.password="$PW" )
node scripts/check-no-test-backend.mjs android/app/build/outputs/apk/release/app-release.apk || { git checkout app.json; exit 1; } # fails the release when the test backend is inside
cp android/app/build/outputs/apk/release/app-release.apk frost-nav.apk
git checkout app.json
sha256sum frost-nav.apk
