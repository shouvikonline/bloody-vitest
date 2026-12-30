#!/bin/sh
# Installs a release's files in both ways and runs a test with each: packaging/test-install.sh RELEASE_DIR
set -eu
release=$(cd "${1:?the folder of a release}" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export HOME="$work/home" NO_COLOR=1
unset XDG_CACHE_HOME
mkdir -p "$HOME" "$work/project"
cd "$work/project"
echo '{"name": "tried", "private": true, "type": "module"}' >package.json
printf "import { expect, test } from 'vitest'\nconst sum = (a: number, b: number) => a + b\ntest('adds', () => { expect(sum(1, 2)).toBe(3) })\n" >sum.test.ts

passes() { "$@" run >out.txt 2>&1 && grep -q 'Tests  1 passed' out.txt || { cat out.txt; exit 1; }; }

sh "$release/install.sh" --from "$release" --prefix "$HOME/.local"
passes "$HOME/.local/bin/bloody-vitest"
echo 'install.sh: ok'
sh "$release/install.sh" uninstall --prefix "$HOME/.local" >/dev/null
test ! -e "$HOME/.local/bin/bloody-vitest"

mkdir bad && cp "$release/SHA256SUMS" bad/
for file in "$release"/*.gz; do echo broken >"bad/${file##*/}"; done
if sh "$release/install.sh" --from bad --prefix "$HOME/.local" 2>err.txt; then echo 'install.sh took a broken file' >&2; exit 1; fi
grep -q "doesn't match its checksum" err.txt
rm -r bad
echo 'a broken download: refused'

npm install --offline --no-audit --no-fund --silent -D "$release"/bloody-vitest-*.tgz
passes npx --no-install bloody-vitest
# As Yarn starts it.
passes node node_modules/bloody-vitest/bin/bloody-vitest
echo 'npm: ok'
