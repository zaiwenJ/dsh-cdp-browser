// One-off probe: which start-menu open paths work in the live page?
import { withPage } from '../dsh/cdp.js'

const out = await withPage('http://localhost:5190/', async (p) => {
  await p.evaluate('window.__XP.skipBoot(); true')
  const direct = await p.evaluate(`window.__XP.toggleStart(); document.querySelector('#start-menu') ? 'OPEN' : 'CLOSED'`)
  const clickPath = await p.evaluate(`document.querySelector('#start-btn').click(); new Promise(r => setTimeout(() => r(document.querySelector('#start-menu') ? 'OPEN' : 'CLOSED'), 200))`)
  const toggleTwice = await p.evaluate(`window.__XP.toggleStart(); document.querySelector('#start-menu') ? 'OPEN' : 'CLOSED'`)
  const soundsAlive = await p.evaluate(`typeof window.__soundsHealth === 'undefined' ? 'unknown' : 'known'`)
  return { direct, clickPath, toggleTwice, soundsAlive }
})
console.log(JSON.stringify(out, null, 2))
