// Probe: which app (if any) hangs openApp()? Fresh reload first, then per-app
// raced opens with a page-side timeout.
import { withPage } from '../dsh/cdp.js'

const IDS = ['calc', 'cmd', 'minesweeper', 'notepad', 'paint', 'explorer', 'ie', 'wmp', 'taskmgr', 'control', 'help', 'search']

const out = await withPage('http://localhost:5190/', async (p) => {
  await p.navigate('http://localhost:5190/', { settleMs: 500 })
  await p.evaluate('window.__XP.skipBoot(); true')
  const per = []
  for (const id of IDS) {
    const r = await p.evaluate(`Promise.race([
      window.__XP.openApp(${JSON.stringify(id)}).then((w) => 'OK:' + (!!w)),
      new Promise((res) => setTimeout(() => res('HANG'), 5000)),
    ])`)
    per.push(`${id}=${r}`)
    await p.evaluate('window.__XP.closeAllWindows(); true')
  }
  return per
})
console.log(out.join('\n'))
