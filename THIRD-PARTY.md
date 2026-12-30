# Third-party material

What comes from others keeps its own licence. Nothing here changes those terms.

| What | Where | Terms |
| --- | --- | --- |
| [vitest](https://github.com/vitest-dev/vitest) 5.1.2. Its behaviour was taken from its published package, its source and its output, and parts of the runtime follow its source closely | `runtime/` | [MIT](LICENSE-vitest), copyright VoidZero Inc. and Vitest contributors |
| vitest's DOM matchers, most of them from [jest-dom](https://github.com/testing-library/jest-dom) | `runtime/vendor-matchers.mjs` | MIT, copyright 2017 Kent C. Dodds |
| [ivya](https://github.com/vitest-dev/ivya) 1.8.2, which finds elements | `runtime/vendor-ivya.mjs` | MIT, copyright 2024 its contributors |
| [Playwright](https://github.com/microsoft/playwright)'s locators, which ivya is a fork of | `runtime/vendor-ivya.mjs` | [Apache License 2.0](LICENSE-playwright), copyright Microsoft Corporation. It contains code derived from [Puppeteer](https://github.com/puppeteer/puppeteer), under the same licence |
| [Blood](https://github.com/anomalyco/blood)'s standard library | the built program | MIT, copyright 2026 Anomaly, with notices of its own. Each release has them in `NOTICES.txt` |

MIT, for the first three:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
