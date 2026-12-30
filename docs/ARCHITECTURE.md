# How it works

Blood has no JavaScript engine, so tests still run in Node, or in a browser. Blood does the rest. In the code, Bloody Vitest is called `bvitest`.

| Blood (`src/`) | JavaScript (`runtime/`, embedded in the program) |
| --- | --- |
| command line, config merging, globs, sharding, ordering | `expect`, `vi`, fixtures, hooks, fake timers |
| worker processes, crash handling, watch mode | module loading, the project's bundle and mocks |
| hoisting `vi.mock`, and mapping positions back | value printing and equality |
| snapshot files and inline snapshots | jsdom and happy-dom set-up |
| differences, stack traces, code frames, all reporters | bundling for a page, and driving the browser |

The two sides exchange JSON, one message per line.

## What makes it fast

Most of a test run is Node loading things, once per process. Four ideas from [rstest](https://rstest.rs) cut that down:

- **One bundle per project.** Every ES module the tests use, test files included, is kept in one file: its finished source, V8's compiled code, and where each import leads. A test file then reads what it needs from there, with nothing to search for or compile. Modules stay separate inside, so mocks, spies, `vi.resetModules` and stack traces work as they would without it.
- **Archives.** The same for what a CommonJS package loads (jsdom, React, Testing Library). happy-dom and the ES modules inside jsdom are merged first, with the project's Rolldown.
- **`--pool=vmForks`.** Files share processes but not state: each gets a new context, module graph, environment variables, working directory and process listeners. A process that grows past 512 MB of live heap is replaced.
- **Index files are stepped over.** `import { format } from 'date-fns'` loads the file that defines `format`, not all the others, when the package says `sideEffects: false`.

There is no build step. The first run fills the bundle as it goes, and after an edit only the changed files are made ready again. A module is used only while its file, and every file its code was derived from, is as it was. A changed `package.json`, `tsconfig.json`, alias or install starts the bundle over.

All of it lives in `~/.cache/bloody-vitest` (or `XDG_CACHE_HOME`), expires by itself, and can be deleted at any time.

## Browser tests

Each worker process has a browser of its own and speaks the DevTools protocol with it.

1. `browser-build.mjs` bundles the test file with everything it imports. A module that the file mocks is replaced by a stand-in, which asks the page what to be.
2. `browser.mjs` serves the bundle, opens a page in a fresh browser context, and passes the page's reports on with their positions led back to the source.
3. `page.mjs` runs in the page, on the same `expect`, `vi` and runner as everywhere else. The files named `page-*` replace the parts that need Node.
4. To click, the page finds the element, waits until it can be used and says where it is. The worker then moves the real pointer there.

One thing is changed in test files on the way. A browser that implements tail calls, as Blood Browser does, drops `test('x', () => expect(a).toBe(b))` from the stack, and with it the line that failed. Such calls have their result stored first.

## Working on it

```sh
./build.sh                # embeds runtime/ into src/runtime_js.blood, then builds ./bloody-vitest
./check.sh                # the same, then unit tests and the fixtures, against real vitest where it can judge
CHROMIUM=1 ./check.sh     # browser tests against vitest in Chromium as well
```

`src/runtime_js.blood` is generated; edit `runtime/` instead. [How to make a release](RELEASING.md).
