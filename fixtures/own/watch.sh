#!/bin/sh
# An index file that was stepped over still reruns the tests that import from it.
set -eu
cd "$(mktemp -d)"
export NO_COLOR=1
echo '{"name":"watched","type":"module","sideEffects":false}' > package.json
echo "export const a = 'a'" > a.ts
echo "export const a = 'other'" > b.ts
echo "export { a } from './a'" > index.ts
printf "import {expect, test} from 'vitest';\nimport {a} from './index';\ntest('a', () => expect(a).toBe('a'));\n" > a.test.ts
"$1" watch "--pool=$2" > out.txt 2>&1 < /dev/null &
watcher=$!
trap 'kill $watcher 2> /dev/null || true' EXIT
wait_for() {
  for _ in $(seq 100); do
    if grep -q "$1" out.txt; then return; fi
    sleep 0.1
  done
  cat out.txt
  exit 1
}
wait_for '1 passed (1)'
echo "export { a } from './b'" > index.ts
wait_for '1 failed (1)'
echo "watch ($2): ok"
