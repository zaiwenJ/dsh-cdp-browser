// Zero-dependency CDP engine for a browser that is ALREADY running with
// --remote-debugging-port. Talks HTTP (target list / new tab) and a raw
// WebSocket (per-page CDP session) using Node built-ins only: global fetch,
// global WebSocket (Node >= 22), node:zlib, node:fs, node:path.
//
// Design rule: NO child_process anywhere. The whole point of this package is
// that it works in a sandbox that forbids spawning/piping — connecting to a
// browser the user started themselves needs no spawn and therefore no
// approval at use time.
import { inflateSync } from 'node:zlib'
import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

export const DEFAULTS = { host: '127.0.0.1', port: 9222 }

export const LAUNCH_HINT = (host = DEFAULTS.host, port = DEFAULTS.port) =>
  `No browser answering on http://${host}:${port} — start one manually (once) with:\n` +
  `  msedge.exe --remote-debugging-port=${port} --remote-allow-origins=* --user-data-dir=<dir> <url>\n` +
  `(the dsh-cdp-browser plugin never starts a browser itself — that is what makes it approval-free)`

export async function fetchJson(url, init, signal) {
  let res
  try {
    res = await fetch(url, { ...init, signal })
  } catch (err) {
    if (err?.name === 'AbortError') throw err
    if (err?.cause?.code === 'ECONNREFUSED' || err?.cause?.code === 'ENOTFOUND') {
      throw new Error(LAUNCH_HINT())
    }
    throw new Error(`${LAUNCH_HINT()}\n(underlying error: ${err.message})`)
  }
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.json()
}

export async function targets({ host = DEFAULTS.host, port = DEFAULTS.port } = {}) {
  return fetchJson(`http://${host}:${port}/json/list`)
}

export async function browserInfo({ host = DEFAULTS.host, port = DEFAULTS.port } = {}) {
  return fetchJson(`http://${host}:${port}/json/version`).catch(() => null)
}

export async function openTarget(url, { host = DEFAULTS.host, port = DEFAULTS.port, preferExisting = true } = {}) {
  const list = await targets({ host, port })
  const pages = list.filter((t) => t.type === 'page')
  if (preferExisting) {
    const exact = pages.find((t) => t.url === url)
    if (exact) return exact
    const prefix = pages.find((t) => t.url.startsWith(url))
    if (prefix) return prefix
  }
  // PUT is the modern /json/new verb; fall back to GET on older builds.
  const spec = `http://${host}:${port}/json/new?${encodeURIComponent(url)}`
  try {
    return await fetchJson(spec, { method: 'PUT' })
  } catch {
    return fetchJson(spec)
  }
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

export class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.ws = null
    this.id = 0
    this.pending = new Map()
    this.listeners = new Map()
  }

  static async connect(wsUrl, signal) {
    const c = new Cdp(wsUrl)
    await c.open(signal)
    return c
  }

  open(signal) {
    return new Promise((resolve, reject) => {
      let ws
      try {
        ws = new WebSocket(this.wsUrl)
      } catch (err) {
        return reject(new Error(`WebSocket construction failed for ${this.wsUrl}: ${err.message}`))
      }
      this.ws = ws
      const onAbort = () => { try { ws.close() } catch { /* noop */ } reject(new DOMException('Aborted', 'AbortError')) }
      if (signal) {
        if (signal.aborted) return onAbort()
        signal.addEventListener('abort', onAbort, { once: true })
      }
      ws.addEventListener('open', () => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      })
      ws.addEventListener('error', () => {
        signal?.removeEventListener('abort', onAbort)
        reject(new Error(`WebSocket failed to ${this.wsUrl}`))
      })
      ws.addEventListener('message', (ev) => {
        let msg
        try { msg = JSON.parse(String(ev.data)) } catch { return }
        if (msg.id !== undefined) {
          const p = this.pending.get(msg.id)
          if (!p) return
          this.pending.delete(msg.id)
          if (msg.error) p.reject(new Error(`${msg.error.message} (code ${msg.error.code})`))
          else p.resolve(msg.result)
        } else if (msg.method) {
          for (const cb of [...(this.listeners.get(msg.method) ?? [])]) cb(msg.params)
        }
      })
    })
  }

  send(method, params = {}) {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }))
  }

  once(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const arr = this.listeners.get(method) ?? []
      const cb = (params) => { clearTimeout(t); resolve(params) }
      const t = setTimeout(() => {
        const i = arr.indexOf(cb)
        if (i >= 0) arr.splice(i, 1)
        reject(new Error(`timed out waiting for CDP event ${method}`))
      }, timeoutMs)
      arr.push(cb)
      this.listeners.set(method, arr)
    })
  }

  close() {
    try { this.ws?.close() } catch { /* noop */ }
  }

  async navigate(url, { settleMs = 400, waitSelector, signal } = {}) {
    await this.send('Page.enable')
    const loaded = this.once('Page.loadEventFired', 30000)
    await this.send('Page.navigate', { url })
    await loaded
    if (waitSelector) await this.waitForSelector(waitSelector, 10000)
    if (settleMs > 0) await sleep(settleMs, signal)
  }

  async evaluate(expression, { awaitPromise = true, userGesture = false } = {}) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture })
    if (r.exceptionDetails) {
      const d = r.exceptionDetails
      throw new Error(`page exception: ${d.text ?? d.exception?.description ?? JSON.stringify(d).slice(0, 300)}`)
    }
    return r.result?.value
  }

  async waitForSelector(sel, timeoutMs = 10000) {
    const t0 = Date.now()
    for (;;) {
      if (await this.evaluate(`!!document.querySelector(${JSON.stringify(sel)})`)) return true
      if (Date.now() - t0 > timeoutMs) throw new Error(`selector ${sel} did not appear within ${timeoutMs}ms`)
      await sleep(150)
    }
  }

  async click(sel) {
    const hit = await this.evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true })()`
    )
    if (!hit) throw new Error(`no element matches ${sel}`)
  }

  async clickXY(x, y) {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    }
  }

  async screenshot() {
    const r = await this.send('Page.captureScreenshot', { format: 'png' })
    if (!r?.data) throw new Error('Page.captureScreenshot returned no data')
    return Buffer.from(r.data, 'base64')
  }

  async screenshotFullPage() {
    const dims = await this.evaluate(
      `({ w: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0),
          h: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0) })`
    )
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: Math.max(1, dims.w), height: Math.max(1, dims.h), deviceScaleFactor: 1, mobile: false,
    })
    try {
      return await this.screenshot()
    } finally {
      await this.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
    }
  }
}

export async function withPage(url, fn, { host, port, targetId, settleMs = 400, waitSelector, signal } = {}) {
  let target
  if (targetId) {
    const list = await targets({ host, port })
    target = list.find((t) => t.id === targetId)
    if (!target) throw new Error(`target ${targetId} not found (it may have closed)`)
  } else if (url) {
    target = await openTarget(url, { host, port })
  } else {
    const list = await targets({ host, port })
    target = list.find((t) => t.type === 'page') ?? list[0]
    if (!target) throw new Error('no open page found — open one first or pass url')
  }
  const page = await Cdp.connect(target.webSocketDebuggerUrl, signal)
  try {
    if (url && target.url !== url) await page.navigate(url, { settleMs, waitSelector, signal })
    else if (settleMs > 0) await sleep(settleMs, signal)
    return await fn(page)
  } finally {
    page.close()
  }
}

// ---------------------------------------------------------------------------
// PNG decode (Chrome screenshot subset: 8-bit, color types 2 and 6, filters 0-4)
// ---------------------------------------------------------------------------
export function decodePng(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG buffer')
  let pos = 8
  let width = 0, height = 0, bitDepth = 8, colorType = 6
  const idat = []
  for (;;) {
    if (pos + 8 > buf.length) throw new Error('truncated PNG')
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    pos += 12 + len
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`unsupported PNG: bitDepth=${bitDepth} colorType=${colorType}`)
  }
  const raw = inflateSync(Buffer.concat(idat))
  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const out = Buffer.alloc(width * height * 4)
  let prev = Buffer.alloc(stride)
  let p = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[p++]
    const line = Buffer.from(raw.subarray(p, p + stride))
    p += stride
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0
      const b = prev[x]
      const c = x >= bpp ? prev[x - bpp] : 0
      let v = line[x]
      switch (filter) {
        case 1: v = (v + a) & 0xff; break
        case 2: v = (v + b) & 0xff; break
        case 3: v = (v + ((a + b) >> 1)) & 0xff; break
        case 4: {
          const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c)
          let pr = a
          if (pc >= pa && pc >= pb) pr = c
          else if (pb >= pa) pr = b
          v = (v + pr) & 0xff
          break
        }
      }
      line[x] = v
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      out[o] = line[x * bpp]
      out[o + 1] = line[x * bpp + 1]
      out[o + 2] = line[x * bpp + 2]
      out[o + 3] = colorType === 6 ? line[x * bpp + 3] : 255
    }
    prev = line
  }
  return { width, height, data: out }
}

export function parseColor(spec) {
  if (Array.isArray(spec)) {
    const [r, g, b] = spec.map(Number)
    if ([r, g, b].some((n) => !Number.isFinite(n))) throw new Error(`bad color ${JSON.stringify(spec)}`)
    return [r, g, b]
  }
  const s = String(spec).trim()
  const hex = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(s)
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split('').map((ch) => ch + ch).join('') : hex[1]
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
  }
  // computed styles come back as rgb()/rgba() (alpha dropped — screenshots are opaque)
  const fn = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+[\d.]+%?)?\s*\)$/i.exec(s)
  if (fn) {
    return [fn[1], fn[2], fn[3]].map((n) => Math.max(0, Math.min(255, Math.round(Number(n)))))
  }
  throw new Error(`bad color "${spec}": use #rrggbb, #rgb, rgb(r,g,b) or [r,g,b]`)
}

export const cssColor = (spec) => { const [r, g, b] = parseColor(spec); return `rgb(${r}, ${g}, ${b})` }

export function samplePixel(img, x, y) {
  const px = Math.min(img.width - 1, Math.max(0, x <= 1 ? Math.round(x * (img.width - 1)) : Math.round(x)))
  const py = Math.min(img.height - 1, Math.max(0, y <= 1 ? Math.round(y * (img.height - 1)) : Math.round(y)))
  const o = (py * img.width + px) * 4
  return [img.data[o], img.data[o + 1], img.data[o + 2]]
}

export function nearColor(a, b, tol = 16) {
  return Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs(a[2] - b[2]) <= tol
}

// ---------------------------------------------------------------------------
// Check runner: one array of checks in, a structured pass/fail report out.
// ---------------------------------------------------------------------------
export async function runChecks(page, checks, { capture = false } = {}) {
  const results = []
  // Lazy screenshot: captured at the FIRST pixel check, so pixel asserts
  // sample the page as it looks at that point in the script (after any
  // earlier clicks), not the pre-interaction state.
  let shot = null
  const ensureShot = async () => {
    if (!shot) shot = decodePng(await page.screenshot())
    return shot
  }
  for (const raw of checks) {
    const c = { name: '', type: 'js', ...raw }
    const started = Date.now()
    try {
      if (c.click !== undefined && c.click !== null) {
        if (typeof c.click === 'string') await page.click(c.click)
        else if (c.click?.x !== undefined && c.click?.y !== undefined) await page.clickXY(c.click.x, c.click.y)
        else if (c.click?.selector) await page.click(c.click.selector)
        await sleep(c.waitMs ?? 150)
      } else if (c.waitMs) {
        await sleep(c.waitMs)
      }
      let ok = false, expected = null, actual = null, note = null
      if (c.type === 'pixel') {
        const img = await ensureShot()
        const got = samplePixel(img, c.x, c.y)
        const want = parseColor(c.color)
        ok = nearColor(got, want, c.tolerance ?? 16)
        expected = `≈${cssColor(want)}`
        actual = `rgb(${got.join(', ')})`
      } else if (c.type === 'css') {
        const value = await page.evaluate(
          `getComputedStyle(document.querySelector(${JSON.stringify(c.selector)}))[${JSON.stringify(c.property)}]`
        )
        actual = value == null ? null : String(value)
        if ('equals' in c) { expected = String(c.equals); ok = actual === expected }
        else if (c.matches !== undefined) { expected = `matches /${c.matches}/`; ok = new RegExp(c.matches).test(actual ?? '') }
        else if (c.contains !== undefined) { expected = `contains "${c.contains}"`; ok = (actual ?? '').includes(c.contains) }
        else { expected = 'exists (style truthy)'; ok = !!actual }
      } else if (c.type === 'dom') {
        actual = await page.evaluate(`(() => {
          const els = [...document.querySelectorAll(${JSON.stringify(c.selector)})]
          if (!els.length) return null
          return ${c.text !== undefined
            ? `(els.find((el) => (el.textContent || '').includes(${JSON.stringify(c.text)})) || els[0]).textContent.trim()`
            : 'true'}
        })()`)
        if (c.absent) {
          expected = 'selector matches nothing'
          ok = actual === null
        } else if (c.text !== undefined) {
          expected = `some match contains "${c.text}"`
          ok = actual !== null && actual.includes(c.text)
        } else {
          expected = 'selector matches'
          ok = actual !== null
        }
      } else {
        actual = await page.evaluate(c.expression)
        if ('equals' in c) {
          ok = JSON.stringify(actual) === JSON.stringify(c.equals)
          expected = JSON.stringify(c.equals)
        } else {
          ok = !!actual
          expected = 'truthy'
        }
      }
      results.push({ name: c.name, type: c.type, ok, expected, actual: fmt(actual), note, ms: Date.now() - started })
    } catch (err) {
      results.push({ name: c.name, type: c.type, ok: false, expected: null, actual: null, note: null, error: err.message, ms: Date.now() - started })
    }
  }
  return { results, shotBuf: capture && shot ? await page.screenshot() : null }
}

const fmt = (v) => {
  if (v === null || v === undefined) return null
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > 240 ? s.slice(0, 240) + '…' : s
}

export async function savePng(buf, savePath) {
  const p = savePath ?? join(tmpdir(), `dsh-cdp-shot-${Date.now()}.png`)
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, buf)
  const img = decodePng(buf)
  return { path: p, width: img.width, height: img.height, bytes: buf.length }
}
