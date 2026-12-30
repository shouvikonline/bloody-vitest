#!/bin/sh
# An archived package that changes on disk has to be loaded anew.
set -eu
cd "$(mktemp -d)"
export XDG_CACHE_HOME="$PWD/cache" NO_COLOR=1
mkdir -p node_modules/pkg
for i in 1 2 3 4 5 6 7 8 9; do echo "exports.v = $i" > "node_modules/pkg/m$i.js"; done
echo "exports.sum = [1,2,3,4,5,6,7,8,9].map((i) => require('./m' + i).v).reduce((a, b) => a + b)" > node_modules/pkg/index.js
echo '{"name":"pkg","version":"1.0.0"}' > node_modules/pkg/package.json
printf "import {expect, test} from 'vitest';\nimport {sum} from 'pkg';\ntest('sum', () => expect(sum).toBe(Number(process.env.WANT)));\n" > a.test.js
WANT=45 "$1" run > out.txt || { cat out.txt; exit 1; }
ls cache/bloody-vitest/archives/*/*.v8 > /dev/null
WANT=45 "$1" run > out.txt || { cat out.txt; exit 1; }
echo "exports.v = 100" > node_modules/pkg/m9.js
WANT=136 "$1" run > out.txt || { cat out.txt; exit 1; }
WANT=136 "$1" run --pool=vmForks > out.txt || { cat out.txt; exit 1; }

# jsdom needs a few ES modules, which only fit in an archive when the project's bundler was found.
for pool in forks vmForks; do
  rm -rf cache app && mkdir app && ln -s "$2" app/node_modules
  printf "// @vitest-environment jsdom\nimport {expect, test} from 'vitest';\ntest('dom', () => expect(document.body).toBeTruthy());\n" > app/dom.test.js
  "$1" run --root app --pool=$pool > out.txt || { cat out.txt; exit 1; }
  grep -q '"bundled":true' cache/bloody-vitest/archives/*/*.idx || { echo "archives: jsdom is incomplete with $pool"; exit 1; }
done
echo "archives: ok"
