// DeepSeek Harness plugin: zero-spawn browser automation + visual verification.
//
// Why zero-spawn matters: a vision/browser plugin that spawns a child process
// and pipes its stdio (e.g. modlens' engine CLI) hits the sandbox's pipe ban
// (EPERM/EINVAL) on every call. This plugin never spawns anything — it
// connects over HTTP + WebSocket to a Chrome/Edge the USER started once with
// --remote-debugging-port. Both transports are plain network sockets, so the
// plugin works in confined mode with zero approvals at use time.
//
// Registered as raw JSON-Schema tools (same pattern as @liustack/modlens):
// no dsh package imports, own argument validation inside execute.
import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  targets, browserInfo, openTarget, withPage, runChecks, savePng, LAUNCH_HINT,
} from './cdp.js'

export const name = 'dsh-cdp-browser'
export const inject = ['tools']

const pretty = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))
const renderText = (_args, value) => [{ type: 'text', text: pretty(value) }]
const present = (title, args, url) => ({
  card: 'generic',
  title,
  kind: 'read',
  rawInput: args,
  ...(typeof url === 'string' && url ? { locations: [{ url }] } : {}),
})

const hostPort = (args) => ({ host: args?.host ?? '127.0.0.1', port: args?.port ?? 9222 })

// -- cdp_status -------------------------------------------------------------
const cdpStatus = {
  name: 'cdp_status',
  description:
    'List targets (tabs) of an already-running Chrome/Edge browser that has CDP enabled (--remote-debugging-port). Also returns the browser version. Use it first to see what is open and grab target ids; this tool starts no process.',
  parameters: {
    type: 'object',
    properties: {
      host: { type: 'string', description: 'CDP host. Default 127.0.0.1' },
      port: { type: 'number', description: 'CDP port. Default 9222' },
    },
  },
  timeoutMs: 15000,
  isConcurrencySafe: () => true,
  presentCall: (args) => present('cdp_status', args),
  output: { render: renderText },
  async execute(args) {
    const hp = hostPort(args)
    const list = await targets(hp)
    const info = await browserInfo(hp)
    return {
      browser: info?.Browser ?? null,
      count: list.length,
      targets: list.map(({ id, type, title, url, webSocketDebuggerUrl }) => ({
        id, type, title, url, webSocketDebuggerUrl,
      })),
    }
  },
}

// -- cdp_open ---------------------------------------------------------------
const cdpOpen = {
  name: 'cdp_open',
  description:
    'Open a URL in the CDP browser (or reuse an existing tab already showing it) and return the target id + websocket url. Use before cdp_eval/cdp_shot/cdp_assert when you want a dedicated tab for a url.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL to open, e.g. http://localhost:5190/' },
      host: { type: 'string', description: 'CDP host. Default 127.0.0.1' },
      port: { type: 'number', description: 'CDP port. Default 9222' },
      preferExisting: { type: 'boolean', description: 'Reuse a tab already showing this url. Default true' },
    },
    required: ['url'],
  },
  timeoutMs: 20000,
  isConcurrencySafe: () => true,
  presentCall: (args) => present('cdp_open', args, args?.url),
  output: { render: renderText },
  async execute(args) {
    const t = await openTarget(args.url, { ...hostPort(args), preferExisting: args.preferExisting ?? true })
    return { id: t.id, type: t.type, title: t.title, url: t.url, webSocketDebuggerUrl: t.webSocketDebuggerUrl }
  },
}

// -- cdp_eval ---------------------------------------------------------------
const cdpEval = {
  name: 'cdp_eval',
  description:
    'Evaluate JavaScript inside a page of the CDP browser (Runtime.evaluate, returnByValue, awaitPromise). Pass expression; optionally url or targetId to pick the tab (default: first page). Promise results are awaited. The value must be JSON-serializable. Useful with page debug hooks like window.__XP.selfTest().',
  parameters: {
    type: 'object',
    properties: {
      expression: { type: 'string', description: 'JavaScript expression to evaluate in the page' },
      url: { type: 'string', description: 'Pick the tab whose url starts with this; also navigates there if no tab matches. Optional.' },
      targetId: { type: 'string', description: 'Exact target id from cdp_status. Overrides url matching. Optional.' },
      awaitPromise: { type: 'boolean', description: 'Await the result if it is a promise. Default true' },
      host: { type: 'string', description: 'CDP host. Default 127.0.0.1' },
      port: { type: 'number', description: 'CDP port. Default 9222' },
    },
    required: ['expression'],
  },
  timeoutMs: 30000,
  isConcurrencySafe: () => true,
  presentCall: (args) => present('cdp_eval', { ...args, expression: String(args?.expression).slice(0, 120) }, args?.url),
  output: { render: renderText },
  async execute(args, exec) {
    const value = await withPage(
      args.url ?? null,
      (page) => page.evaluate(args.expression, { awaitPromise: args.awaitPromise !== false }),
      { ...hostPort(args), targetId: args.targetId, settleMs: 0, signal: exec?.signal }
    )
    return { value, type: value === null ? 'null' : typeof value }
  },
}

// -- cdp_shot ---------------------------------------------------------------
const cdpShot = {
  name: 'cdp_shot',
  description:
    'Take a PNG screenshot of a page in the CDP browser. Navigates to url first when given and the tab differs (waits for load + settleMs + optional waitSelector). Saves to savePath (absolute path; default <tmp>/dsh-cdp-shot-<ts>.png) and returns {path, width, height, bytes}. Pair with cdp_assert pixel checks for full visual verification.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL to navigate to before shooting. Optional; defaults to current page.' },
      targetId: { type: 'string', description: 'Exact target id from cdp_status. Optional.' },
      savePath: { type: 'string', description: 'Absolute path for the PNG. Optional.' },
      settleMs: { type: 'number', description: 'Extra settle time after load. Default 400' },
      waitSelector: { type: 'string', description: 'CSS selector to wait for after load. Optional.' },
      fullPage: { type: 'boolean', description: 'Capture the full scrollable page. Default false' },
      host: { type: 'string', description: 'CDP host. Default 127.0.0.1' },
      port: { type: 'number', description: 'CDP port. Default 9222' },
    },
  },
  timeoutMs: 60000,
  isConcurrencySafe: () => true,
  presentCall: (args) => present('cdp_shot', { ...args, savePath: args?.savePath ?? null }, args?.url),
  output: { render: renderText },
  async execute(args, exec) {
    const png = await withPage(
      args.url ?? null,
      (page) => (args.fullPage ? page.screenshotFullPage() : page.screenshot()),
      {
        ...hostPort(args),
        targetId: args.targetId,
        settleMs: args.settleMs ?? 400,
        waitSelector: args.waitSelector,
        signal: exec?.signal,
      }
    )
    return savePng(png, args.savePath)
  },
}

// -- cdp_assert -------------------------------------------------------------
const cdpAssert = {
  name: 'cdp_assert',
  description:
    'Run deterministic visual/DOM checks against a page in the CDP browser and return a pass/fail report — the agent-facing version of a visual regression suite. checks is an array of {name, type, ...}:\n' +
    '- {type:"pixel", x, y, color:"#rrggbb", tolerance?} — sample the screenshot at x,y (0..1 = relative to width/height, >=1 = absolute px), compare to color (tolerance default 16).\n' +
    '- {type:"css", selector, property, equals?|matches?|contains?} — computed style check.\n' +
    '- {type:"dom", selector, text?, absent?} — selector matches (absent:true asserts it matches NOTHING; text asserts some match contains the text).\n' +
    '- {type:"js", expression, equals?} — evaluate, deep-compare against equals or require truthy.\n' +
    'Every check accepts optional click ("selector" | {selector} | {x,y}) and waitMs first, so one call can script interactions (e.g. open the start menu, then assert). Returns {passed, failed, total, results:[{name,type,ok,expected,actual,error?,ms}]} and optionally writes reportPath (JSON) + a screenshot next to it.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL to test. Optional; defaults to current page.' },
      targetId: { type: 'string', description: 'Exact target id from cdp_status. Optional.' },
      checks: {
        type: 'array',
        items: { type: 'object' },
        description: 'The check list (see tool description for check shapes).',
      },
      settleMs: { type: 'number', description: 'Extra settle time after load. Default 300' },
      shot: { type: 'boolean', description: 'Also save the evidence screenshot (next to reportPath, else tmp). Default false' },
      reportPath: { type: 'string', description: 'Absolute path to write results.json. Optional.' },
      host: { type: 'string', description: 'CDP host. Default 127.0.0.1' },
      port: { type: 'number', description: 'CDP port. Default 9222' },
    },
    required: ['checks'],
  },
  timeoutMs: 300000,
  isConcurrencySafe: () => true,
  presentCall: (args) =>
    present('cdp_assert', { url: args?.url ?? null, checks: args?.checks?.length ?? 0 }, args?.url),
  output: { render: renderText },
  async execute(args, exec) {
    if (!Array.isArray(args.checks) || args.checks.length === 0) {
      throw new Error('cdp_assert needs a non-empty checks array')
    }
    const { results, shotBuf } = await withPage(
      args.url ?? null,
      (page) => runChecks(page, args.checks, { capture: true }),
      {
        ...hostPort(args),
        targetId: args.targetId,
        settleMs: args.settleMs ?? 300,
        signal: exec?.signal,
      }
    )
    const report = {
      passed: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      total: results.length,
      screenshotPath: null,
      reportPath: args.reportPath ?? null,
      results,
    }
    if (shotBuf && (args.shot || args.reportPath)) {
      const base = args.reportPath
        ? args.reportPath.replace(/\.json$/i, '')
        : join(tmpdir(), `dsh-cdp-assert-${Date.now()}`)
      const shotPath = `${base}.png`
      const info = await savePng(shotBuf, shotPath)
      report.screenshotPath = info.path
    }
    if (args.reportPath) {
      await mkdir(dirname(args.reportPath), { recursive: true })
      await writeFile(args.reportPath, JSON.stringify(report, null, 2))
    }
    return report
  },
}

export function apply(ctx, config = {}) {
  if (!ctx?.tools?.register) {
    throw new Error('[dsh-cdp-browser] ctx.tools.register is missing — the plugin needs the "tools" scope')
  }
  for (const tool of [cdpStatus, cdpOpen, cdpEval, cdpShot, cdpAssert]) {
    try {
      ctx.tools.register(tool)
    } catch (err) {
      console.error(`[dsh-cdp-browser] ${tool.name} registration skipped: ${err}`)
    }
  }
}
