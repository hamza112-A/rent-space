#!/bin/sh
# Writes /tmp/env.js from env at container start, so one built image works
# in every environment without a rebuild (phase 1's runtime-config hook).
# Only public values belong here — anything written to this file is sent to
# every visitor's browser.
set -e

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

API_BASE_URL_ESCAPED=$(json_escape "${APP_API_BASE_URL:-}")
STRIPE_KEY_ESCAPED=$(json_escape "${APP_STRIPE_PUBLISHABLE_KEY:-}")

cat > /tmp/env.js <<EOF
window.__APP_CONFIG__ = {
  API_BASE_URL: "${API_BASE_URL_ESCAPED}",
  STRIPE_PUBLISHABLE_KEY: "${STRIPE_KEY_ESCAPED}"
};
EOF

echo "40-runtime-config.sh: wrote /tmp/env.js"
