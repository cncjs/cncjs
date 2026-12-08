# Connection E2E tests

Install the project dependencies. Then install Playwright Chromium and run the tests:

```sh
PLAYWRIGHT_SKIP_BROWSER_GC=1 yarn exec playwright install chromium
yarn test:e2e
```

The environment variable prevents Playwright from deleting browser versions
used by other projects.

To use a different Chromium executable, set `E2E_CHROMIUM_EXECUTABLE` to its
absolute path before running the tests.

The runner builds an isolated copy of CNCjs and uses a mock serial port. It does
not connect to physical hardware or simulate Grbl execution. Screenshots and
other artifacts are saved under `output/e2e/`. Copy them elsewhere before a
build that cleans `output/`.
