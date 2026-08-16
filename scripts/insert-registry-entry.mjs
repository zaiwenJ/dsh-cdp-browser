// Insert the registry entry into awesome-dsh-plugin's plugins.json,
// textually (no whole-file reformat), at its alphabetical position.
// Usage: node insert-registry-entry.mjs <plugins.json> <registry-entry.json>
import { readFileSync, writeFileSync } from 'node:fs'

const [file, entryPath] = process.argv.slice(2)
const text = readFileSync(file, 'utf8')
const entry = JSON.parse(readFileSync(entryPath, 'utf8'))
const lines = text.split('\n')

const nameRe = /^\s*"name":\s*"([^"]+)",?\s*$/
let insertAt = -1
for (let i = 0; i < lines.length; i++) {
  const m = nameRe.exec(lines[i])
  if (m && m[1].toLowerCase() > entry.name.toLowerCase()) { insertAt = i; break }
}
if (insertAt === -1) {
  // alphabetical tail: insert before the array-closing bracket
  insertAt = lines.findIndex((l) => l.trim() === ']')
  if (insertAt === -1) throw new Error('no insertion point found')
}
// the next entry's opening brace sits one line above its "name" line
let anchor = insertAt
while (anchor > 0 && lines[anchor - 1].trim() !== '{') anchor--
const raw = JSON.stringify(entry, null, 2).split('\n')
const block = raw.map((l, i) => {
  if (i === 0) return '  {'
  if (i === raw.length - 1) return '  },'
  return ' ' + l
})
lines.splice(anchor, 0, ...block)
writeFileSync(file, lines.join('\n') + (text.endsWith('\n') ? '\n' : ''))
console.log(`inserted "${entry.name}" before line ${anchor + 1}`)
