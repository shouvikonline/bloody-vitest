# How close it is to vitest

Bloody Vitest follows vitest 5.1.2. `node conformance.mjs DIR` runs a project under both and lists every test that ends differently.

| Suite | Same outcome |
| --- | --- |
| `fixtures/kitchen`, failure texts too | 63 of 63 |
| `fixtures/project`: React, jsdom, lodash, setup files, failure texts too | 12 of 12 |
| `fixtures/browser`, against vitest in Chromium | 33 of 33 |
| The first two on Linux, Arm64 and x86-64, and with the program for Intel Macs | the same, and the browser tests pass |
| vitest's own unit tests, in either pool | about 2,190 of 2,240 |
| vitest's own browser tests, against vitest in Chromium | 456 of 481 |

The rest mostly need something listed below, or fail under vitest too when run outside its repository.

The x86-64 programs were tested under emulation on an Apple silicon Mac. Windows has not been validated: [WSL](https://learn.microsoft.com/windows/wsl/) should work the same, as it is Linux. A native Windows program would need work first, because the code expects paths that start with `/`.

## What it does not do

- **Vite plugins.** Aliases, assets, CSS modules, `.env` files, `import.meta.env` and `import.meta.glob` work. What a plugin would transform, such as a `.vue` file, does not.
- Projects, coverage, type checking, benchmarks, `globalSetup`, the UI, custom reporters and `--changed`. Settings for these are named in a warning and ignored.
- `expectTypeOf` and `assertType` are accepted and check nothing.
- The `github-actions` reporter writes annotations but no job summary.
- In a browser, [a few more](BROWSER.md#what-doesnt).

`threads` and `vmThreads` run as `forks` and `vmForks`.

## Where it differs

Modules are real ES modules here, which shows in a few places:

- A name missing from a `vi.mock` factory is `undefined`. vitest throws when it is read. The error a test then fails with says which mock lacks it.
- In a file that calls `vi.mock`, named imports are read once, then again before each test and after `vi.spyOn`. A module that reassigns an export halfway through a test is not noticed.
- Two `export *` that provide the same name cancel out, as the language says. Vite takes the first.
- A package that claims `sideEffects: false` but has some may not run them, because [index files are stepped over](ARCHITECTURE.md#what-makes-it-fast).
- `vi.spyOn(module, 'name', 'get')` does not work on a module. Spying on an exported function does.
- With `vmForks`, values Node itself creates come from another context, as in vitest: an error from `node:fs` is not `instanceof Error`.
