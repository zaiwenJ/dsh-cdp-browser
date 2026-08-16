## What

Adds [dsh-cdp-browser](https://github.com/zaiwenJ/dsh-cdp-browser) to the **Tools & Capabilities / 工具与能力** category (one line in `README.md`, one line in `README.zh.md`).

## Why it exists

Browser/vision plugins that spawn a child process and pipe its stdio collide with the harness sandbox's pipe ban (EPERM/EINVAL) on every call. This plugin never spawns anything: it connects over HTTP + WebSocket to a Chrome/Edge the user already launched with `--remote-debugging-port`, so it works in confined mode with **zero approvals at use time** and needs no vision model.

## Repo requirements checklist

- [x] `dsh.bundle` manifest declared (`dsh.bundle.patch` → `cordis.patch.yml` with a plain `insert: id/name` row)
- [x] Real working code: five registered tools — `cdp_status`, `cdp_open`, `cdp_eval`, `cdp_shot`, `cdp_assert`
- [x] `dsh-plugin` topic added to the repo
- [x] Zero npm dependencies (Node built-ins: fetch, WebSocket, zlib PNG decode), Node ≥ 22
- [x] End-to-end verified against a real Edge: 13/13 checks — screenshot decode, pixel assertions against gradient stops, scripted start-menu interaction
- [x] MIT licensed, bilingual README

Install: `dsh plugin --profile web add github:zaiwenJ/dsh-cdp-browser`
