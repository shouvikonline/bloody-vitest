# ![Bloody Vitest](docs/assets/banner.png)

<p align="center">
  <b>Your vitest tests, as they are, in a fraction of the time.</b><br>
  One 2 MB program, written in <a href="https://blood-lang.org">Blood</a>. No dev server inside.<br>
  <sub>An independent project, not affiliated with the Vitest team.</sub>
</p>

<p align="center">
  <a href="docs/COMPATIBILITY.md"><img alt="Follows vitest 5.1.2" src="https://shieldcn.dev/badge/follows-vitest_5.1.2.svg?size=xs&amp;variant=secondary"></a>
  <a href="#quickstart"><img alt="Tested on macOS and Linux" src="https://shieldcn.dev/badge/tested_on-macOS_%7C_Linux.svg?size=xs&amp;variant=secondary"></a>
  <a href="#quickstart"><img alt="Needs Node 24.12" src="https://shieldcn.dev/badge/needs-Node_24.12.svg?size=xs&amp;variant=secondary"></a>
  <a href="https://blood-lang.org"><img alt="Written in Blood" src="https://shieldcn.dev/badge/written_in-Blood.svg?size=xs&amp;variant=secondary"></a>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#what-its-for">What it's for</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#browser-tests">Browser tests</a> ·
  <a href="#good-to-know">Good to know</a> ·
  <a href="#docs">Docs</a>
</p>

## Quickstart

In a project with vitest tests:

```sh
npm install -D bloody-vitest
npx bloody-vitest run
```

Or install it once, for every project:

```sh
curl -fsSL https://raw.githubusercontent.com/shouvikonline/bloody-vitest/main/install.sh | sh
bloody-vitest run
```

That's it. Your tests, your `vitest.config.ts` and your imports stay as they are: `import { test } from 'vitest'` leads to Bloody Vitest's own runtime.

It needs Node 24.12 or later on the `PATH`, or in `BLOODY_VITEST_NODE`, and one of these:

| | |
| --- | --- |
| macOS 15 or later | Apple silicon and Intel |
| Linux with glibc 2.28 or later | x86-64 with AVX2, and Arm64 from Armv8.2. Ubuntu 20.04, Debian 10, RHEL 8 and newer |
| Windows | Not validated, but it should work the same in [WSL](https://learn.microsoft.com/windows/wsl/), which is Linux. There is no native program yet |

Want more speed? Let test files share processes, each in a fresh context:

```sh
bloody-vitest run --pool=vmForks
```

## What it's for

- **Big suites.** 300 test files over 5,000 modules in 2.3 seconds, or 0.6 with `vmForks`. vitest takes 6.1.
- **Component tests.** React and Testing Library in jsdom or happy-dom, with nothing to set up.
- **Browser tests.** Real layout, real clicks, real keys. They run in [Blood Browser](https://github.com/context-dot-dev/blood-browser), so there's no Chromium to download.
- **Watch mode.** Save a file, and the tests that use it run again. Only what changed is prepared again.
- **Mocks, spies, snapshots, fake timers.** `vi.mock`, inline snapshots, fixtures, `expect.poll` and the rest of the API.

## Benchmarks

| | vitest | rstest | Bloody Vitest | Time saved over vitest | Time saved over rstest |
| --- | ---: | ---: | ---: | ---: | ---: |
| 300 files over 5,000 modules | 6.11&nbsp;s | 3.55&nbsp;s | 2.29&nbsp;s | **63%** | **35%** |
| 100 React files in jsdom | 6.65&nbsp;s | 3.40&nbsp;s | 2.14&nbsp;s | **68%** | **37%** |
| 60 React files in a browser | 2.80&nbsp;s | – | 1.00&nbsp;s | **64%** | – |
| 20 files, each importing one of 2,000 re-exports | 2.98&nbsp;s | 0.41&nbsp;s | 0.19&nbsp;s | **94%** | **54%** |
| 200 small test files | 1.79&nbsp;s | 1.34&nbsp;s | 1.07&nbsp;s | **40%** | **20%** |

With `--pool=vmForks` in all three:

| | vitest | rstest | Bloody Vitest | Time saved over vitest | Time saved over rstest |
| --- | ---: | ---: | ---: | ---: | ---: |
| 300 files over 5,000 modules | 3.33&nbsp;s | 1.72&nbsp;s | 0.61&nbsp;s | **82%** | **65%** |
| 100 React files in jsdom | 1.85&nbsp;s | 1.24&nbsp;s | 0.72&nbsp;s | **61%** | **42%** |
| 20 files, each importing one of 2,000 re-exports | 2.96&nbsp;s | 0.46&nbsp;s | 0.23&nbsp;s | **92%** | **50%** |
| 200 small test files | 0.68&nbsp;s | 0.45&nbsp;s | 0.30&nbsp;s | **56%** | **33%** |

<sub>vitest 5.1.2, rstest 1.0.1 and the whole command, start to finish. Median of five runs on an Apple M5 Pro, after one to fill the caches; a first run is slower. The suites are generated, so your project will differ. In a browser, vitest used headless Chromium and Bloody Vitest used Blood Browser. <a href="docs/BENCHMARKS.md">How to run them yourself</a>.</sub>

## Commands

| Goal | Example |
| --- | --- |
| Run everything once | `bloody-vitest run` |
| Watch, and run again on changes | `bloody-vitest` |
| Run some files | `bloody-vitest run src/api` |
| Run the test at a line | `bloody-vitest run src/api.test.ts:42` |
| Run tests by name | `bloody-vitest run -t "logs in"` |
| Share processes between files | `bloody-vitest run --pool=vmForks` |
| Run in a browser | `bloody-vitest run --browser` |
| Update snapshots | `bloody-vitest run -u` |
| Split a suite over machines | `bloody-vitest run --shard=1/3` |
| Write a report for CI | `bloody-vitest run --reporter=junit --outputFile=report.xml` |
| List tests without running them | `bloody-vitest list` |

`bloody-vitest --help` lists the rest. If you installed it with npm, put `npx` in front.

## Browser tests

Tests that need a browser get [Blood Browser](https://github.com/context-dot-dev/blood-browser): 26 MB, and it starts in 20 milliseconds. Add it to your project:

```sh
npm install -D @context-dot-dev/blood-browser
```

If your config already turns on vitest's browser mode, there's nothing else to do. The `provider` and `instances` in it can stay, for the days you run vitest itself. Without a config, pass `--browser`.

```tsx
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Counter } from './Counter'

test('counts', async () => {
  await render(<Counter />)
  await page.getByRole('button', { name: 'Add one' }).click()
  await expect.element(page.getByRole('heading')).toHaveTextContent('Count is 1')
})
```

Want to be sure it works in Chrome too? Point it at one, and the same tests run there:

```sh
BLOODY_VITEST_BROWSER=/path/to/chrome bloody-vitest run
```

[What works in a browser, and what doesn't](docs/BROWSER.md)

## Good to know

It's early. Not there yet:

- **Vite plugins** are ignored, with a warning. TypeScript, JSX, CSS modules, assets, aliases and `.env` files work without any, but `.vue` and `.svelte` files don't.
- **Coverage, projects, type tests, `globalSetup` and the UI** are ignored too, also with a warning.
- **`threads`** runs as processes.
- **`toMatchScreenshot`** isn't there. `page.screenshot()` is.
- **Windows** has no program of its own, only WSL.

How close is it? Of vitest's own unit tests, about 2,190 of 2,240 end the same way, and 456 of 481 of its browser tests. [Every known difference](docs/COMPATIBILITY.md)

## Docs

[Compatibility](docs/COMPATIBILITY.md) · [Browser tests](docs/BROWSER.md) · [Benchmarks](docs/BENCHMARKS.md) · [How it works](docs/ARCHITECTURE.md)

## Build from source

You need [Blood](https://github.com/anomalyco/blood#readme) 0.0.25 and Clang.

```sh
./build.sh    # builds ./bloody-vitest
./check.sh    # the same, then every test, against real vitest where it can judge
```

[How the code is laid out](docs/ARCHITECTURE.md) · [How to make a release](docs/RELEASING.md)

## License

[MIT](LICENSE). Parts of it follow vitest's source, and it carries code from other projects. Those keep [their own terms](THIRD-PARTY.md).

**Why it exists:** to find out how much of a test run is the tests. Most of it turned out to be Node looking for files, reading them and compiling them, again and again. So this keeps the answers.
