#!/usr/bin/env bash
# Start the local stack, rebuild it from ../supabase/migrations, run the pgTAP tests, then the server tests.
# Everything is shown on screen and also saved to logs/test-full-<timestamp>.log.
set -o pipefail
cd "$(dirname "$0")/.."

mkdir -p logs
log="logs/test-full-$(date +%Y%m%d-%H%M%S).log"
ln -sf "$(basename "$log")" logs/test-full-latest.log
echo "Logging to server/$log"

{
  npm run db:start &&
  npm run db:reset &&
  npm run test:db &&
  npm test
} 2>&1 | tee "$log"
status=$?

echo
echo "Exit code $status. Full log: server/$log (also server/logs/test-full-latest.log)"
exit $status
