#!/bin/sh
# Builds, runs the unit tests, compares with real vitest on the fixtures in both pools, and checks
# what vitest cannot confirm.
set -eu
cd "$(dirname "$0")"
./build.sh
blood test
[ -d fixtures/node_modules ] || npm install --prefix fixtures --no-audit --no-fund
for pool in forks vmForks; do
  for project in kitchen project; do MESSAGES=1 node conformance.mjs "fixtures/$project" "--pool=$pool"; done
  ./bloody-vitest run --root fixtures/own --pool=$pool --maxWorkers=1 --reporter=dot
  fixtures/own/watch.sh "$PWD/bloody-vitest" $pool
done
./bloody-vitest run --root fixtures/browser --exclude t/fails.test.ts --reporter=dot
# Against vitest in Chromium, when `npx --prefix fixtures playwright install chromium` was run.
if [ -n "${CHROMIUM:-}" ]; then MESSAGES=1 node conformance.mjs fixtures/browser; fi
fixtures/own/archives.sh "$PWD/bloody-vitest" "$PWD/fixtures/node_modules"
node fixtures/own/bundle.mjs "$PWD/bloody-vitest"
