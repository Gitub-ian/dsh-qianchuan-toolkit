// whitelist.mjs —— 从素材数据库 xlsx 生成素材判据表（白名单 / 黑名单 / 中性）
// 用法: node whitelist.mjs build <素材数据库.xlsx> [--out=FILE] [--roi=1.5] [--roi-lt=1.4] [--cost=200] [--cost-zero=80] [--days=7]
// 产出 JSON: { builtAt, source, rule, stat, rows: { <归一化标题>: [[ct, roi, cost, cls], ...] }, titles: {...} }
//   cls: 2=白名单(ROI>1.5)
//        1=黑名单(整体消耗>200 且 ROI<1.4；或 整体消耗>80 且 ROI=0；ROI 的 - 记 0)
//        0=中性
//   titles 仅为兼容旧读法（只含白名单标题）；勾选逻辑从 1.1.16 起读 rows，按标题+发布时间消歧判白/判黑。
// 口径（用户 2026-12-09 定）：ROI 的 - 表示净成交 0、ROI=0，属于 < 1.4，消耗 > 200 时会进黑名单；
// 1.1.17 追加：消耗 > 80 且 ROI = 0 也划入黑名单（用户 2026-12-09 定）。
import fs from 'node:fs'
import path from 'node:path'
import { readXlsx } from './xlsx.mjs'
import { normTitle, num, ctSec } from './selrule.mjs'

const norm = normTitle

function pickOut(argv) {
  return (argv.find((a) => a.startsWith('--out=')) || '').split('=').slice(1).join('=') || null
}

export function build(inFile, opts = {}) {
  const roiGt = Number(opts.roi || 1.5)
  const roiLt = Number(opts.roiLt || 1.4)
  const costGt = Number(opts.cost || 200)
  const costZeroGt = Number(opts.costZero || 80)
  const days = Number(opts.days || 7)
  const sheets = readXlsx(inFile)
  const sh = sheets.find((s) => s.name === 'Sheet1') || sheets[0]
  if (!sh || !sh.rows.length) throw new Error('没读到工作表')
  const hdr = sh.rows[0].map((x) => String(x).trim())
  const col = (name) => hdr.indexOf(name)
  const iMid = col('素材ID'), iCt = col('素材创建时间'), iName = col('素材视频名称'), iRoi = col('综合营销ROI'), iCost = col('整体消耗')
  if (iMid < 0 || iName < 0 || iRoi < 0) throw new Error('表头缺列：需要 素材ID/素材视频名称/综合营销ROI，实际=' + JSON.stringify(hdr))
  if (iCost < 0) throw new Error('表头缺列：需要 整体消耗（黑名单判据），实际=' + JSON.stringify(hdr))
  const rows = Object.create(null)
  const titles = Object.create(null)
  let rowsN = 0, withCt = 0, wl = 0, blk = 0, mid = 0, noName = 0, noCt = 0
  const dates = []
  for (let k = 1; k < sh.rows.length; k++) {
    const r = sh.rows[k]
    const mid0 = String(r[iMid] || '').trim()
    if (!mid0) continue
    rowsN++
    if (iCt >= 0 && r[iCt]) dates.push(String(r[iCt]))
    const e = iCt >= 0 ? ctSec(r[iCt]) : null
    if (e == null) { noCt++; continue }
    withCt++
    const roiRaw = num(r[iRoi])
    const roi = roiRaw == null ? 0 : roiRaw
    const costRaw = num(r[iCost])
    const cost = costRaw == null ? 0 : costRaw
    const isBlk = (cost > costGt && roi < roiLt) || (cost > costZeroGt && roi <= 0)
    const isWl = roi > roiGt
    const cls = isBlk ? 1 : isWl ? 2 : 0
    if (cls === 1) blk++; else if (cls === 2) wl++; else mid++
    const t = norm(r[iName])
    if (!t) { noName++; continue }
    if (!rows[t]) rows[t] = []
    rows[t].push([e, roi, cost, cls])
    if (isWl) {
      const ctRaw = String(r[iCt] || '')
      if (!titles[t]) titles[t] = { mid: mid0, roi, ct: ctRaw, cts: ctRaw ? [ctRaw] : [], mids: [mid0] }
      else {
        const en = titles[t]
        if (!en.mids.includes(mid0)) en.mids.push(mid0)
        if (!Array.isArray(en.cts)) en.cts = en.ct ? [en.ct] : []
        if (ctRaw && !en.cts.includes(ctRaw)) en.cts.push(ctRaw)
        if (roi > en.roi) { en.roi = roi; en.mid = mid0 }
      }
    }
  }
  const dupTitles = Object.keys(rows).filter((k) => rows[k].length > 1).length
  const noteBlack = '整体消耗>' + costGt + ' 且 ROI<' + roiLt + '；或 整体消耗>' + costZeroGt + ' 且 ROI=0（ROI 的 - 按 0）'
  const out = {
    builtAt: new Date().toISOString(),
    source: path.basename(inFile),
    rule: { metric: '1小时净成交', field: '综合营销ROI', key: '标题+发布时间(消歧)', roiGt, roiLt, costGt, costZeroGt, recentDays: days, note: noteBlack },
    stat: {
      rows: rowsN, withCt, noCt, wl, blk, mid,
      titles: Object.keys(titles).length, allTitles: Object.keys(rows).length, dupTitles, noName,
      dateMin: dates.length ? dates.slice().sort()[0] : '',
      dateMax: dates.length ? dates.slice().sort().slice(-1)[0] : '',
    },
    rows,
    titles,
  }
  console.log('WL-BUILD rows=' + rowsN + ' withCt=' + withCt + ' wl=' + wl + ' blk=' + blk + ' mid=' + mid + ' titles=' + out.stat.titles + ' allTitles=' + out.stat.allTitles + ' dup=' + dupTitles + ' noName=' + noName)
  return out
}

function main() {
  const argv = process.argv.slice(2)
  const cmd = argv[0]
  if (cmd !== 'build') { console.log('usage: node whitelist.mjs build <素材数据库.xlsx> [--out=FILE] [--roi=1.5] [--roi-lt=1.4] [--cost=200] [--cost-zero=80] [--days=7]'); process.exit(2) }
  const inFile = argv[1]
  if (!inFile) { console.log('缺少素材数据库路径'); process.exit(2) }
  const arg = (k, d) => { const a = argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d }
  const outFile = pickOut(argv) || path.join(path.dirname(inFile), 'whitelist-' + new Date().toISOString().slice(0, 10) + '.json')
  const o = build(inFile, { roi: arg('roi', '1.5'), roiLt: arg('roi-lt', '1.4'), cost: arg('cost', '200'), costZero: arg('cost-zero', '80'), days: arg('days', '7') })
  fs.writeFileSync(outFile, JSON.stringify(o, null, 1))
  console.log('WL-OUT ' + outFile + ' bytes=' + fs.statSync(outFile).size)
  process.exit(0)
}

if (process.argv[1] && import.meta.url === 'file:///' + process.argv[1].replace(/\\/g, '/').replace(/^\//, '')) main()
