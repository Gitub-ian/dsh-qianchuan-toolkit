// matlib-xlsx.mjs —— 在投素材库（素材库表单）导出
// 读 $QC_WORKDIR/align/matlib/plan-*.json（newmat 补素材时自动全量写入），
// 输出 xlsx：素材明细 / 计划汇总 / 说明。
// 用法: node matlib-xlsx.mjs [--dir=align/matlib] [--out=align/素材库表单-YYYY-MM-DD.xlsx] [--aavid=ID] [--only=计划ID,...] [--since=<epoch秒|ISO时间>]
// 1.1.58 E5：--only/--since 只导指定/变动计划（默认文件名带 -增量-HHmmss，不覆盖当日全量表）
import fs from 'node:fs'
import path from 'node:path'
import { writeXlsx } from './xlsx.mjs'

const W = process.env.QC_WORKDIR || process.cwd()
const argv = process.argv.slice(2)
const argOf = (k, d) => { const x = argv.find((a) => a.startsWith('--' + k + '=')); return x ? x.split('=').slice(1).join('=') : d }
const DIR = path.isAbsolute(argOf('dir', '')) ? argOf('dir', '') : path.join(W, argOf('dir', 'align/matlib'))
const p2 = (n) => String(n).padStart(2, '0')
const today = new Date()
const dstr = today.getFullYear() + '-' + p2(today.getMonth() + 1) + '-' + p2(today.getDate())
const AVID = argOf('aavid', '')
const ONLY = argOf('only', '')
const SINCE_RAW = argOf('since', '')
const onlySet = ONLY ? new Set(ONLY.split(',').map((x) => String(x).trim()).filter(Boolean)) : null
const sinceTs = (() => {
  if (!SINCE_RAW) return null
  if (/^\d+(\.\d+)?$/.test(SINCE_RAW)) return Number(SINCE_RAW)
  const d = new Date(SINCE_RAW)
  if (isNaN(d.getTime())) { console.error('ERR-BAD-SINCE --since 无法解析: ' + SINCE_RAW + '（用 epoch 秒或 ISO 时间）'); process.exit(2) }
  return Math.floor(d.getTime() / 1000)
})()
const tsSec = (v) => {
  if (v === null || v === undefined || v === '') return 0
  if (typeof v === 'number') return v > 1e12 ? Math.floor(v / 1000) : v
  const n = Number(v)
  if (!Number.isNaN(n)) return n > 1e12 ? Math.floor(n / 1000) : n
  const d = new Date(v); return isNaN(d.getTime()) ? 0 : Math.floor(d.getTime() / 1000)
}
const hhmmss = () => { const d = new Date(); const q = (n) => String(n).padStart(2, '0'); return q(d.getHours()) + q(d.getMinutes()) + q(d.getSeconds()) }
const OUT = argOf('out', '') || (onlySet || sinceTs !== null
  ? path.join(W, 'align', '素材库表单-' + dstr + '-增量-' + hhmmss() + '.xlsx')
  : path.join(W, 'align', '素材库表单-' + dstr + '.xlsx'))

const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /^plan-.*\.json$/.test(f)) : []
const plans = []
for (const f of files) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))
    if (AVID && String(j.aavid || '') !== String(AVID)) continue
    if (onlySet && !onlySet.has(String(j.planId))) continue
    if (sinceTs !== null && tsSec(j.syncedAt) < sinceTs) continue
    plans.push(j)
  } catch (e) { console.log('SKIP-BAD ' + f + ' ' + String(e.message).slice(0, 80)) }
}
const fmt = (s) => { if (!s) return ''; const d = new Date(s * 1000); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) }
const ts = (s) => { if (!s) return ''; const d = new Date(s); if (isNaN(d.getTime())) return String(s); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) }

const rows = [['计划ID', '计划名称', '抖音号', '视频ID', '抖音号UID', '素材标题', '发布时间', '是否已勾选', '同步时间']]
const sum = [['计划ID', '计划名称', '抖音号数', '素材数', '已勾选数', '新增', '移除', '上次同步']]
let mats = 0, selN = 0
const sorted = plans.slice().sort((a, b) => String(a.planId).localeCompare(String(b.planId)))
for (const p of sorted) {
  let n = 0, sel = 0
  for (const a of (p.awemes || [])) {
    const cards = (a.cards || []).slice().sort((x, y) => (y.ct || 0) - (x.ct || 0))
    for (const c of cards) {
      rows.push([String(p.planId), String(p.planName || ''), String(a.name || ''), String(c.vid || ''), String(c.uid || ''), String(c.title || '').slice(0, 200), fmt(c.ct), c.sel ? '是' : '否', ts(p.syncedAt)])
      n++; if (c.sel) sel++
    }
  }
  mats += n; selN += sel
  sum.push([String(p.planId), String(p.planName || ''), String((p.awemes || []).length), String(n), String(sel), String((p.diff && p.diff.added) || 0), String((p.diff && p.diff.removed) || 0), ts(p.syncedAt)])
}
const note = [
  ['说明', ''],
  ['口径', '本表 = 在投素材库（素材库表单）：每条在投计划 × 抖音号 × 素材卡片。'],
  ['来源', 'newmat.mjs 补素材时自动全量重刷（align/matlib/plan-<计划ID>.json）；全账户覆盖可另跑 snapshot.mjs。'],
  ['视频ID', '抖音视频ID（卡片 itemid），不是千川素材ID；与素材数据表对比请用「素材标题」匹配。'],
  ['是否已勾选', '是 = 该卡片已勾选在计划里（素材已挂上）；否 = 主页可见但未勾选。'],
  ['同步时间', '该计划最后一次被 newmat 读卡片的北京时间。'],
  ['生成时间', ts(new Date().toISOString())],
]
writeXlsx(OUT, [
  { name: '素材明细', rows, widths: [18, 34, 18, 22, 22, 60, 18, 10, 18], freeze: true, filter: true, header: true },
  { name: '计划汇总', rows: sum, widths: [18, 34, 10, 10, 10, 8, 8, 18], freeze: true, filter: true, header: true },
  { name: '说明', rows: note, widths: [12, 90], header: false },
])
console.log('MATLIB-XLSX plans=' + sorted.length + ' mats=' + mats + ' sel=' + selN + ' filter=' + (onlySet ? 'only=' + onlySet.size : (sinceTs !== null ? 'since=' + SINCE_RAW : '全量')) + ' out=' + OUT)
console.log('MLIB files=' + files.length + ' plans=' + plans.length + ' mats=' + mats + ' sel=' + selN + ' out=' + OUT)