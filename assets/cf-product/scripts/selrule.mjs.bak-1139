// selrule.mjs —— 素材勾选判据（1.1.16 起）：标题为主键 + 发布时间消歧，判白/判黑/中性
// 来源：素材数据库 xlsx → whitelist.mjs build → align/whitelist-<日期>.json 的 rows
//   rows[<归一化标题>] = [[<创建时间秒>, <综合营销ROI>, <整体消耗>, <类别>], ...]
//   类别：2=白名单(ROI>1.5)
//         1=黑名单(整体消耗>200 且 ROI<1.4；或 整体消耗>80 且 ROI=0；ROI 的 "-" 记 0)
//         0=中性
// 单张卡片：取同标题里「创建时间离卡片发布时间最近」的一行，按该行类别判定。
//   黑白条件互斥（>1.5 与 <1.4），一行不可能同时命中两类——同一标题多条素材也不会串行。

export const SELRULE_VER = 2
// ===== 1.1.36（用户 2026-12-15 定）素材勾选统一规则 =====
// 凡涉及素材勾选（复制计划 / 在投补素材 / 定点补素材）只认这里，别处不许再写时间常量。
//   规则 A｜黑白名单 = 素材质量，与时间无关（whitelist.mjs build -> whitelist JSON 的 titles/rows）
//   规则 B｜时间窗口 = 近 RECENT_DAYS 天，独立一条；--days=N 只作临时覆盖
//   公式：未勾选 且 非黑 且（标题命中白名单 或 发布时间在近 N 天）
//   兜底：某号一张候选都没有、且原本一张没勾 -> 取最近发布 FALLBACK_TOP 条（非黑）
export const RECENT_DAYS = 30
export const FALLBACK_TOP = 3

export function isCand(card, o = {}) {
  if (!card || card.sel === 1) return false
  if (o.cls === 'blk') return false
  const ct = Number(card.ct) || 0
  const win = Number(o.win != null ? o.win : Number(o.days || RECENT_DAYS) * 86400)
  const nowS = Number(o.nowS || Date.now() / 1000)
  return (ct > 0 && nowS - ct <= win) || o.cls === 'wl'
}

export function pickFallback(cards, o = {}) {
  const top = Number(o.top || FALLBACK_TOP)
  const ok = (cards || []).filter((c) => c && c.sel !== 1 && !(o.clsOf && o.clsOf(c) === 'blk'))
  ok.sort((a, b) => (Number(b.ct) || 0) - (Number(a.ct) || 0))
  return ok.slice(0, top)
}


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
