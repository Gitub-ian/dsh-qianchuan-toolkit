// snap2records.mjs —— 把 snapshot.mjs 的 JSONL 快照转成 db.mjs 可读的 records-*.csv
// 用法: node snap2records.mjs [--in=<快照目录>] [--out=<输出目录>] [--snap=<snapId前缀>]
import fs from 'node:fs'
import path from 'node:path'
const argOf = (k, d) => { const x = process.argv.slice(2).find((a) => a.startsWith('--' + k + '=')); return x ? x.split('=')[1] : d }
const W = process.env.QC_WORKDIR || process.cwd()
const IN = argOf('in', path.join(W, 'align', 'snapshots'))
const OUT = argOf('out', path.join(W, 'align', 'snap-records'))
const ONLY = argOf('snap', '')
fs.mkdirSync(OUT, { recursive: true })
const files = fs.readdirSync(IN).filter((f) => /^snap-.*\.jsonl$/.test(f) && (!ONLY || f.indexOf(ONLY) >= 0)).sort()
const seen = new Set()
const byAavid = new Map()
let plans = 0
let mats = 0
let dup = 0
for (const f of files) {
  const lines = fs.readFileSync(path.join(IN, f), 'utf8').split(String.fromCharCode(10))
  for (const ln of lines) {
    if (!ln.trim()) continue
    let rec
    try { rec = JSON.parse(ln) } catch (e) { continue }
    plans++
    for (const m of rec.materials || []) {
      const nick = String(m.aweme || '').trim()
      const title = String(m.title || '').trim()
      if (!nick || !title) continue
      mats++
      const key = [rec.planId, nick, title.replace(/[\s\u3000#＃]+/g, ''), m.date || ''].join('|')
      if (seen.has(key)) { dup++; continue }
      seen.add(key)
      const arr = byAavid.get(rec.aavid) || []
      arr.push({ ts: rec.ts, planId: rec.planId, planName: rec.planName, nick: nick, title: title, pub: m.date || '', mid: m.mid || '' })
      byAavid.set(rec.aavid, arr)
    }
  }
}
function esc(v) { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
let written = 0
for (const [aavid, rows] of byAavid) {
  const p = path.join(OUT, 'records-snapshot-' + aavid + '.csv')
  const head = ['time', 'planId', 'planName', 'aweme', 'title', 'publishTime', 'mode', 'materialId']
  const body = rows.map((r) => [r.ts, r.planId, r.planName, r.nick, r.title, r.pub, 'snapshot', r.mid].map(esc).join(','))
  fs.writeFileSync(p, '\uFEFF' + [head.join(','), ...body].join('\r\n') + '\r\n')
  written++
}
console.log('SNAP2REC files=' + files.length + ' plans=' + plans + ' mats=' + mats + ' dup=' + dup + ' csv=' + written + ' out=' + OUT)
