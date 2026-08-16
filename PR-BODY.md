## What

Adds [dsh-cdp-browser](https://github.com/zaiwenJ/dsh-cdp-browser) — a zero-spawn CDP browser-control plugin for DeepSeek Harness.

## Why it exists

Vision/browser plugins that spawn a child process and pipe its stdio collide with the harness sandbox's pipe ban (EPERM/EINVAL) on every call. This plugin never spawns anything: it connects over HTTP + WebSocket to a Chrome/Edge the user already launched with `--remote-debugging-port`, so it works in confined mode with **zero approvals at use time**.

## Tools

- `cdp_status` — list browser targets + version
- `cdp_open` — open (or reuse) a tab for a url
- `cdp_eval` — evaluate JS in a page (awaitPromise, returnByValue)
- `cdp_shot` — navigate + PNG screenshot to an absolute path
- `cdp_assert` — scripted interaction + deterministic checks (pixel / css / dom / js) with a pass/fail report

## Quality

- Zero npm dependencies — Node built-ins only (fetch, WebSocket, zlib PNG decode), Node ≥ 22
- End-to-end verified against a real Edge: 13/13 checks — screenshot decode, pixel assertions against Luna gradient stops, scripted start-menu interaction
- Bilingual README with deterministic-testing notes, MIT licensed
- Registry entry validated against this repository's schema (name/owner/url/category/description/npm/stars/install/added)

Install: `dsh plugin --profile web add github:zaiwenJ/dsh-cdp-browser`
