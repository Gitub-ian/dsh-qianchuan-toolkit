import fs from 'node:fs'
const [f, n] = process.argv.slice(2)
try {
  const j = JSON.parse(fs.readFileSync(f, 'utf8'))
  const arr = j.aw || j.awemes || []
  const names = arr.map((x) => (typeof x === 'string' ? x : (x && x.name) || ''))
  process.stdout.write(names.includes(n) ? '1' : '0')
} catch (e) { process.stdout.write('0') }