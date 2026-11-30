#!/bin/bash
# Build Shotgun Navigator locally with Xcode and install it.
#   scripts/ios-local.sh sim      iOS Simulator
#   scripts/ios-local.sh device   connected/paired iPhone
# BACKEND=docker (default): the docker-compose API on this Mac.
# BACKEND=hosted: the published server.
# Device overrides: TEAM_ID, IOS_DEVICE (devicectl identifier), SIM.
set -euo pipefail
cd "$(dirname "$0")/.."
export LANG=en_US.UTF-8
target=${1:?usage: ios-local.sh sim|device}

if [ "${BACKEND:-docker}" = hosted ]; then
  export EXPO_PUBLIC_API_SCHEME=https EXPO_PUBLIC_DOMAIN=drive-directions.replit.app
else
  # .local name rather than an IP: survives network changes, and iOS permits
  # plain HTTP to it (NSAllowsLocalNetworking).
  export EXPO_PUBLIC_API_SCHEME=http EXPO_PUBLIC_DOMAIN="$(scutil --get LocalHostName).local:8080"
fi
echo "API: $EXPO_PUBLIC_API_SCHEME://$EXPO_PUBLIC_DOMAIN"

# Regenerate the native project when it is missing or app.json changed.
if [ ! -d ios/Pods ] || [ app.json -nt ios/.prebuilt ]; then
  CI=1 npx expo prebuild --platform ios --no-install
  touch ios/.prebuilt
fi
# expo-speech-recognition needs iOS 16.4; below that CocoaPods silently leaves
# it out and the app dies with "Cannot find native module".
node -e '
const fs=require("fs"),p="ios/Podfile.properties.json",j=JSON.parse(fs.readFileSync(p));
j["ios.deploymentTarget"]="16.4";fs.writeFileSync(p,JSON.stringify(j,null,2)+"\n")'
sed -i '' 's/IPHONEOS_DEPLOYMENT_TARGET = 15\.1/IPHONEOS_DEPLOYMENT_TARGET = 16.4/' ios/ShotgunNavigator.xcodeproj/project.pbxproj
# pnpm encodes peer versions in folder names, so pod paths go stale after an install.
if [ ../../pnpm-lock.yaml -nt ios/Pods/Manifest.lock ] || ! grep -q ExpoSpeechRecognition ios/Pods/Manifest.lock; then
  (cd ios && pod install) && touch ios/Pods/Manifest.lock
fi
echo "export NODE_BINARY=$(command -v node)" > ios/.xcode.env.local
# Push needs a dedicated App ID and profile; not needed to run locally.
/usr/libexec/PlistBuddy -c 'Delete :aps-environment' ios/ShotgunNavigator/ShotgunNavigator.entitlements 2>/dev/null || true
# Metro's cache does not reliably notice a changed EXPO_PUBLIC_* value.
rm -rf "${TMPDIR:-/tmp}"/metro-cache

build() {
  xcodebuild -workspace ios/ShotgunNavigator.xcworkspace -scheme ShotgunNavigator \
    -configuration Release -derivedDataPath "ios/build/$target" -quiet "$@" build
}
if [ "$target" = sim ]; then
  sim=${SIM:-iPhone 17}
  build -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' ARCHS="$(uname -m)" CODE_SIGN_IDENTITY=-
  xcrun simctl boot "$sim" 2>/dev/null || true
  open -a Simulator
  xcrun simctl bootstatus "$sim"
  xcrun simctl install "$sim" ios/build/sim/Build/Products/Release-iphonesimulator/ShotgunNavigator.app
  xcrun simctl launch "$sim" com.roadrage.navigator
else
  : "${TEAM_ID:?set TEAM_ID to your Apple developer team}"
  : "${IOS_DEVICE:?set IOS_DEVICE (see: xcrun devicectl list devices)}"
  build -sdk iphoneos -destination 'generic/platform=iOS' DEVELOPMENT_TEAM="$TEAM_ID" CODE_SIGN_STYLE=Automatic
  xcrun devicectl device install app --device "$IOS_DEVICE" ios/build/device/Build/Products/Release-iphoneos/ShotgunNavigator.app
  xcrun devicectl device process launch --device "$IOS_DEVICE" com.roadrage.navigator || echo "Installed; tap the app icon to open it."
fi
