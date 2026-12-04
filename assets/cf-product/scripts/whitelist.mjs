// whitelist.mjs —— 从「素材数据库.xlsx」抽白名单（1小时净成交口径的 综合营销ROI > 阈值）
// 用法: node whitelist.mjs build <素材数据库.xlsx> [--out=FILE] [--roi=1.5] [--days=7]
// 产出 JSON: { builtAt, source, rule, stat, titles: { <归一化标题>: { mid, roi, ct, mids } } }
// 复制计划时 pick-all.mjs --whitelist=FILE 按「归一化完整标题」精确匹配卡片；另叠加「近 N 天发布」规则（读卡片 createtime）
import fs from 'node:fs'
import path from 'node:path'
import { readXlsx } from './xlsx.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export function norm(s) { return String(s == null ? '' : s).replace(/[\s\u00a0#＃]+/g, '') }

function num(v) {
  const s = String(v == null ? '' : v).trim()
  if (!s || s === '-' || s === '--') return null
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

function pickOut(argv) {
  return (argv.find((a) => a.startsWith('--out=')) || '').split('=').slice(1).join('=') || null
}

export function build(inFile, opts = {}) {
  const roiGt = Number(opts.roi || 1.5)
  const days = Number(opts.days || 7)
  const sheets = readXlsx(inFile)
  const sh = sheets.find((s) => s.name === 'Sheet1') || sheets[0]
  if (!sh || !sh.rows.length) throw new Error('没读到工作表')
  const hdr = sh.rows[0].map((x) => String(x).trim())
  const col = (name) => hdr.indexOf(name)
  const iMid = col('素材ID'), iCt = col('素材创建时间'), iName = col('素材视频名称'), iRoi = col('综合营销ROI')
  if (iMid < 0 || iName < 0 || iRoi < 0) throw new Error('表头缺列：需要 素材ID/素材视频名称/综合营销ROI，实际=' + JSON.stringify(hdr))
  const titles = Object.create(null)
  let rows = 0, withRoi = 0, wl = 0, noName = 0
  const dates = []
  for (let k = 1; k < sh.rows.length; k++) {
    const r = sh.rows[k]
    const mid = String(r[iMid] || '').trim()
    if (!mid) continue
    rows++
    if (iCt >= 0 && r[iCt]) dates.push(String(r[iCt]))
    const roi = num(r[iRoi])
    if (roi == null) continue
    withRoi++
    if (!(roi > roiGt)) continue
    wl++
    const t = norm(r[iName])
    if (!t) { noName++; continue }
    const ctRaw = String(r[iCt] || '')
    if (!titles[t]) titles[t] = { mid, roi, ct: ctRaw, cts: ctRaw ? [ctRaw] : [], mids: [mid] }
    else {
      const e = titles[t]
      if (!e.mids.includes(mid)) e.mids.push(mid)
      if (!Array.isArray(e.cts)) e.cts = e.ct ? [e.ct] : []
      if (ctRaw && !e.cts.includes(ctRaw)) e.cts.push(ctRaw)
      if (roi > e.roi) { e.roi = roi; e.mid = mid }
    }
  }
  const dupTitles = Object.keys(titles).filter((k) => titles[k].mids.length > 1).length
  const out = {
    builtAt: new Date().toISOString(),
    source: path.basename(inFile),
    rule: { metric: '1小时净成交', field: '综合营销ROI', roiGt, recentDays: days },
    stat: { rows, withRoi, wl, titles: Object.keys(titles).length, dupTitles, noName, dateMin: dates.length ? dates.slice().sort()[0] : '', dateMax: dates.length ? dates.slice().sort().slice(-1)[0] : '' },
    titles,
  }
  console.log('WL-BUILD rows=' + rows + ' withRoi=' + withRoi + ' wl=' + wl + ' titles=' + out.stat.titles + ' dup=' + dupTitles + ' noName=' + noName)
  return out
}

function main() {
  const argv = process.argv.slice(2)
  const cmd = argv[0]
  if (cmd !== 'build') { console.log('usage: node whitelist.mjs build <素材数据库.xlsx> [--out=FILE] [--roi=1.5] [--days=7]'); process.exit(2) }
  const inFile = argv[1]
  if (!inFile) { console.log('缺少素材数据库路径'); process.exit(2) }
  const outFile = pickOut(argv) || path.join(path.dirname(inFile), 'whitelist-' + new Date().toISOString().slice(0, 10) + '.json')
  const o = build(inFile, { roi: (argv.find((a) => a.startsWith('--roi=')) || '').split('=')[1], days: (argv.find((a) => a.startsWith('--days=')) || '').split('=')[1] })
  fs.writeFileSync(outFile, JSON.stringify(o, null, 1))
  console.log('WL-OUT ' + outFile + ' bytes=' + fs.statSync(outFile).size)
  process.exit(0)
}

if (process.argv[1] && import.meta.url === 'file:///' + process.argv[1].replace(/\\/g, '/').replace(/^\//, '')) main()
