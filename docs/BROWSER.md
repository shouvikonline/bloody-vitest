# Browser tests

A test file in browser mode runs inside a real page: real layout, real styles, real focus. Bloody Vitest bundles the file with your project's Rolldown, opens a page for it, and sends clicks and keys through the browser, so the page sees them as a person's.

## Which browser

| | |
| --- | --- |
| By default | [Blood Browser](https://github.com/context-dot-dev/blood-browser), from your project's `node_modules` or the `PATH` |
| With `BLOODY_VITEST_BROWSER=/path/to/program` | That one. Any Chromium-based browser works |

If neither is there, the run stops and says what to install. Nothing is downloaded behind your back.

The `provider` and `instances` in a vitest config are not used, except that `server.browser` gives a test the first instance's name. Firefox and WebKit are not started.

## Turning it on

```ts
export default defineConfig({
  test: {
    browser: { enabled: true, viewport: { width: 1280, height: 720 } }
  }
})
```

or `bloody-vitest run --browser`. Tests get 15 seconds and hooks get 30, as in vitest, because pages take time to settle. Browser tests need Rolldown, which comes with Vite 8.

## What works

- **Finding elements.** `page.getByRole`, `getByLabelText`, `getByText` and the others, `filter`, `and`, `or`, `nth`, `frameLocator` and `locators.extend`. It is the same library vitest uses, so what matches and what an error says are the same too.
- **Using them.** Click, double click, hover, fill, type, clear, tab, select, upload, drag and drop, wheel, `userEvent.pointer` and `userEvent.keyboard`.
- **Checking them.** `expect.element` with all of vitest's DOM matchers, and ARIA snapshots.
- **Everything else in `vitest/browser`.** `commands`, including your own from `browser.commands`, `cdp()`, `page.viewport`, `page.screenshot` and `utils`.
- **Mocks.** `vi.mock` with a factory, `{ spy: true }` or a `__mocks__` file, `vi.importActual`, `vi.doMock`.
- **What tests import.** TypeScript, JSX, CSS and CSS modules, Sass, Less and PostCSS through your Vite, JSON, assets, `import.meta.env`, `import.meta.glob` and module workers.

Each file gets a page of its own, with no cookies or storage from another. It runs in the page itself and not in an iframe.

## What doesn't

- `toMatchScreenshot`, traces and the browser UI.
- Custom commands that use Playwright's `page`, `frame` or `context`. Use `cdp()`.
- Vite plugins and `browser.testerScripts`.
- Tailwind through its Vite plugin. Through PostCSS it works like any other PostCSS plugin.

## Blood Browser and Chrome

Blood Browser is not Chrome, and a few of vitest's own tests notice:

- An event's `offsetX` and `offsetY` are only right while the event is being handled.
- An element that appears under a pointer that is not moving is not hovered until it moves.
- `Console.messageAdded` is not sent over `cdp()`.

It also lays out some pages differently. When a test is about pixels, run it in Chrome as well.
