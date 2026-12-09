// selrule.mjs —— 素材勾选判据（1.1.16 起）：标题为主键 + 发布时间消歧，判白/判黑/中性
// 来源：素材数据库 xlsx → whitelist.mjs build → align/whitelist-<日期>.json 的 rows
//   rows[<归一化标题>] = [[<创建时间秒>, <综合营销ROI>, <整体消耗>, <类别>], ...]
//   类别：2=白名单(ROI>1.5)
//         1=黑名单(整体消耗>200 且 ROI<1.4；或 整体消耗>80 且 ROI=0；ROI 的 "-" 记 0)
//         0=中性
// 单张卡片：取同标题里「创建时间离卡片发布时间最近」的一行，按该行类别判定。
//   黑白条件互斥（>1.5 与 <1.4），一行不可能同时命中两类——同一标题多条素材也不会串行。

export const SELRULE_VER = 1

export const normTitle = (s) => String(s == null ? '' : s).replace(/[\s\u00a0#＃]+/g, '')

export function num(v) {
  const s = String(v == null ? '' : v).trim()
  if (!s || s === '-' || s === '--') return null
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

// 素材数据库里的「素材创建时间」按本地时区 +08:00 解释，转成秒
export function ctSec(s) {
  const m = String(s == null ? '' : s).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!m) return null
  const t = Date.parse(m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + '+08:00')
  return Number.isFinite(t) ? Math.floor(t / 1000) : null
}

// 从 whitelist JSON（含 rows）建索引；没有 rows 时退化为空索引（调用方回落到纯标题匹配）
export function loadRule(obj) {
  const src = obj && obj.rows ? obj.rows : {}
  const map = new Map()
  for (const [t, arr] of Object.entries(src)) {
    if (!Array.isArray(arr) || !arr.length) continue
    const list = arr
      .map((r) => ({ ct: Number(r[0]) || 0, roi: Number(r[1]) || 0, cost: Number(r[2]) || 0, cls: Number(r[3]) || 0 }))
      .filter((x) => x.ct > 0)
    if (list.length) map.set(t, list)
  }
  return { map, size: map.size, rule: (obj && obj.rule) || null }
}

// 返回 { cls: 'blk'|'wl'|'mid'|'none', row }
export function classify(rule, title, ctSecVal) {
  if (!rule || !rule.map || !rule.map.size) return { cls: 'none', row: null }
  const t = normTitle(title)
  const arr = t ? rule.map.get(t) : null
  if (!arr || !arr.length) return { cls: 'none', row: null }
  const ct = Number(ctSecVal) || 0
  let best = arr[0]
  let bd = Infinity
  for (const x of arr) {
    const d = Math.abs(x.ct - ct)
    if (d < bd) { bd = d; best = x }
  }
  return { cls: best.cls === 1 ? 'blk' : best.cls === 2 ? 'wl' : 'mid', row: best }
}
