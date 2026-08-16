// End-to-end proof of the zero-spawn architecture: this script STARTS NO
// PROCESS. It connects to (a) the dev server on :5190 and (b) an Edge the
// user already launched with edge-debug.cmd (CDP :9222), using only fetch +
// WebSocket. Run it under the normal sandbox — no approval needed:
//
//   node plugins/dsh-cdp-browser/test/e2e.mjs
import assert from 'node:assert'
import {
  targets, browserInfo, withPage, decodePng, samplePixel, nearColor, runChecks,
} from '../dsh/cdp.js'

const URL = 'http://localhost:5190/'
let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
  if (!ok) failures++
}

// 1. CDP reachable + browser identity
const [list, info] = [await targets(), await browserInfo()]
check('CDP reachable', Array.isArray(list) && list.length > 0, `targets=${list.length}`)
check('browser is Edge', /edg/i.test(info?.Browser ?? ''), info?.Browser)

// 2. XP app loads and self-tests through the page's own debug hook.
//    skipBoot() forces the desktop state (the app otherwise waits at login).
//    Always RELOAD first: a long-lived tab accumulates state across scripted
//    sweeps and can wedge openApp — fresh page = deterministic (probe-apps.mjs).
const self = await withPage(URL, async (page) => {
  await page.navigate(URL, { settleMs: 500 })
  return page.evaluate(`window.__XP ? (window.__XP.skipBoot(), window.__XP.selfTest()) : null`)
})
check('window.__XP.selfTest() answered', self && typeof self === 'object', JSON.stringify(self)?.slice(0, 160))
check('selfTest ok', self?.ok !== false)

// 3. Screenshot + pixel checks (deterministic: skip boot, force the default
//    blue theme, then sample the exact gradient-stop colors from shell.css)
const shot = await withPage(URL, async (page) => {
  await page.navigate(URL, { settleMs: 400 })
  await page.evaluate(`(window.__XP.skipBoot(), window.__XP.closeAllWindows(), true)`)
  await new Promise((r) => setTimeout(r, 400))
  await page.evaluate(`window.__XP.setTheme('blue'); true`)
  await new Promise((r) => setTimeout(r, 200))
  return page.screenshot()
})
const img = decodePng(shot)
check('screenshot decoded', img.width > 800 && img.height > 400, `${img.width}x${img.height}`)

// #245edb — the long flat middle of the Luna taskbar gradient (18%..88%).
// closeAllWindows() cleared the task buttons, so the center sample is pure gradient.
const TASKBAR_FLAT = [0x24, 0x5e, 0xdb]
const gotTaskbar = samplePixel(img, 0.5, 0.992)
check('taskbar center matches #245edb', nearColor(gotTaskbar, TASKBAR_FLAT, 34),
  `got rgb(${gotTaskbar.join(',')})`)
const gotStart = samplePixel(img, 0.055, 0.965)
check('start button is Luna green', gotStart[1] > gotStart[0] + 25 && gotStart[1] > gotStart[2] + 25,
  `got rgb(${gotStart.join(',')})`)

// 4. Scripted interaction + checks through the check runner
const { results } = await withPage(URL, (page) =>
  runChecks(page, [
    { name: 'ensure desktop state', type: 'js', expression: `(window.__XP.skipBoot(), window.__XP.closeAllWindows(), document.querySelector('#start-menu') && window.__XP.toggleStart(), true)`, waitMs: 400 },
    { name: 'start menu closed initially', type: 'dom', selector: '#start-menu', absent: true },
    { name: 'start menu opens after one click', type: 'dom', selector: '#start-menu', click: '#start-btn' },
    { name: 'start button shows open state', type: 'js', expression: `document.querySelector('#start-btn').classList.contains('open')`, equals: true },
    { name: 'desktop icon present', type: 'dom', selector: '.xp-desktop-icon', text: '我的电脑' },
    { name: 'taskbar uses luna gradient', type: 'css', selector: '#taskbar', property: 'backgroundImage', contains: 'linear-gradient' },
  ])
)
for (const r of results) check(`${r.type}:${r.name}`, r.ok, r.error ?? (r.actual === null ? 'not found' : String(r.actual).slice(0, 80)))

console.log(failures === 0 ? '\nALL E2E CHECKS PASSED (zero spawn, zero approval)' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
