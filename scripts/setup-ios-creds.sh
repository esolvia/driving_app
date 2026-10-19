#!/bin/bash
set -e
# Rebuild the p8 key from the Replit secret (strips stray spaces/newlines)
P8_PATH=/tmp/AuthKey_UBW8AK283G.p8
RAW=$(echo "$EXPO_ASC_P8_KEY" | tr -d ' \n\r\t')
{
  echo "[REDACTED-CREDENTIAL]"
} > "$P8_PATH"
echo "✅ Key written to $P8_PATH"

cd artifacts/road-rage-mobile
EXPO_ASC_KEY_PATH="$P8_PATH" \
EAS_BUILD_NO_EXPO_GO_WARNING=true \
EXPO_NO_CAPABILITY_SYNC=1 \
npx eas-cli@latest credentials:configure-build --platform ios --profile production
