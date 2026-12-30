# Benchmarks

```sh
./build.sh
npm install --prefix bench
npx --prefix bench playwright install chromium-headless-shell   # for vitest's browser tests
node bench/run.mjs                                              # or `node bench/run.mjs 10` for ten runs
```

It takes about five minutes and prints the table in the README.

## What is measured

The whole command, from start to exit. The runners take turns, so that something else keeping the machine busy hits all of them alike. The first round fills every runner's cache and is not counted. The number is the median. "Time saved" is how much shorter the run got: 60% turns 10 seconds into 4.

| Suite | What it is |
| --- | --- |
| 200 small test files | Two tests each and next to nothing to load: the cost of starting a file |
| 100 React files in jsdom | Five tests each with Testing Library |
| 20 files, each importing one of 2,000 re-exports | An index file in a package with `sideEffects: false` |
| 300 files over 5,000 modules | Each reaches about 200 small TypeScript modules |
| 60 React files in a browser | Three tests each, with real clicks and typing |

[`bench/suites.mjs`](../bench/suites.mjs) writes them. They are made up, and shaped to show one cost each. A real suite has all of these at once, and its tests do work that no runner can shorten.

## The numbers in the README

30 December 2026, Apple M5 Pro with 18 cores and 48 GB, macOS 26.7, Node 24.18. vitest 5.1.2 on Vite 8.4.6, rstest 1.0.1, jsdom 31.3, React 19.3, Playwright 1.66.1 with its headless Chromium, Blood Browser 0.1.13. Five runs each. The machine was in normal use, so expect a few percent either way.

In a browser the two tools differ in both the runner and the browser. Bloody Vitest driving the same Chromium takes about as long as vitest does, so there the gain comes from Blood Browser.

## First runs and edits

A first run has to fill the caches. On the suite with 5,000 modules it took about 4.4 seconds, measured separately. After an edit to a file that most tests use, the next run took 2.4 seconds, against 3.8 for rstest.
