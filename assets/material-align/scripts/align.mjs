/**
 * align.mjs — 素材上传对齐查验：把「素材上传对齐表」逐行比对加投历史数据库。
 *
 * 用法：
 *   node align.mjs check <对齐表.xlsx> [--out=OUT.xlsx] [--json=OUT.json]
 *                        [--records=DIR[,DIR]] [--db=db.json] [--exclude=SUBSTR ...]
 *   node align.mjs report <对齐表.xlsx> [--json=OUT.json]      # 只打印，不写 xlsx
 *
 * 判据：同一「抖音昵称」+「视频文案片段」是否命中数据库里的加投记录。
 *   L1 文案前缀精确一致      -> 已添加（依据：文案前缀精确）
 *   L2 文案片段被标题包含    -> 已添加（依据：文案片段包含）
 *   L3 前 12 字子串命中      -> 已添加（依据：前12字兜底，建议抽查）
 *   L4 相似度 >= 阈值(0.72)  -> 已添加（依据：相似度）
 *   L5 昵称对不上但文案精确  -> 已添加（依据：昵称不一致-文案命中，建议核对昵称）
 *   其余                     -> 未添加
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { readXlsx, writeXlsx } from './xlsx.mjs'
import { loadRecords, norm, normNick, recordDirs, qcWorkdir } from './db.mjs'

/* ------------------------------------------------------------------ 参数 */

function flags(argv, name) {
  return argv.filter((a) => a.startsWith('--' + name + '=')).map((a) => a.slice(name.length + 3))
}
function has(argv, name) {
  return argv.includes('--' + name)
}

/* -------------------------------------------------------- 日期与文案解析 */

/** Excel 序列号 -> yyyy-mm-dd（1900 闰年 bug 已按 Excel 口径处理）。 */
export function excelDate(v) {
  const s = String(v == null ? '' : v).trim()
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(s)) return s.slice(0, 10).replace(/\//g, '-')
  const n = Number(s)
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return s
  const ms = Math.round((n - 25569) * 86400000)
  const d = new Date(ms)
  const p = (x) => String(x).padStart(2, '0')
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate())
}

/** 从抖音分享口令里取「的作品】」到「... / http」之间的文案片段。 */
export function extractFrag(link) {
  const s = String(link == null ? '' : link)
  const m = s.match(/】([\s\S]+?)(?:\.\.\.|…|https?:\/\/)/)
  return (m ? m[1] : '').trim()
}

export function extractNick(link) {
  const m = String(link || '').match(/【([\s\S]+?)的作品】/)
  return m ? m[1].trim() : ''
}

/** 最长公共子序列相似度（归一化后），0~1。 */
export function similarity(a, b) {
  const s = norm(a)
  const t = norm(b)
  if (!s || !t) return 0
  if (s === t) return 1
  const n = s.length
  const m = t.length
  let prev = new Uint16Array(m + 1)
  let cur = new Uint16Array(m + 1)
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cur[j] = s[i - 1] === t[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    }
    const tmp = prev
    prev = cur
    cur = tmp
    cur.fill(0)
  }
  return prev[m] / Math.max(n, m)
}

/* -------------------------------------------------------------- 读取对齐表 */

export function readAlignSheet(path) {
  const sheets = readXlsx(path)
  const sh = sheets.find((s) => s.rows.length > 1) || sheets[0]
  if (!sh) throw new Error('对齐表里没有数据')
  const head = sh.rows[0].map((h) => String(h || '').trim())
  const find = (kw, fallback) => {
    const i = head.findIndex((h) => h.includes(kw))
    return i >= 0 ? i : fallback
  }
  const cols = {
    date: find('日期', 0),
    link: find('链接', 1),
    nick: find('昵称', 2),
    product: find('产品', 3),
    brand: find('品牌', 4),
    status: find('处理', 5),
  }
  const rows = []
  sh.rows.slice(1).forEach((r, i) => {
    if (!r || r.every((x) => String(x || '').trim() === '')) return
    const link = String(r[cols.link] || '')
    const nickCell = String(r[cols.nick] || '').trim()
    const nick = nickCell || extractNick(link)
    rows.push({
      row: i + 2,
      date: excelDate(r[cols.date]),
      link,
      nick,
      product: String(r[cols.product] || '').trim(),
      brand: String(r[cols.brand] || '').trim(),
      frag: extractFrag(link),
      hasStatus: String(r[cols.status] || '').trim(),
    })
  })
  return { sheetName: sh.name, cols, rows }
}

/* ------------------------------------------------------------------ 匹配 */

/**
 * matchRows(rows, dbRows, opts) -> [{ ...row, verdict, reason, sim, plans, when, hitTitle, clue }]
 */
export function matchRows(rows, dbRows, opts = {}) {
  const SIM_MIN = opts.simMin == null ? 0.72 : opts.simMin
  const byNick = new Map()
  for (const r of dbRows) {
    const k = normNick(r.aweme)
    if (!byNick.has(k)) byNick.set(k, [])
    byNick.get(k).push(r)
  }
  const out = []
  for (const row of rows) {
    const fn = norm(row.frag)
    const nk = normNick(row.nick)
    const pool = byNick.get(nk) || []
    const decide = (hits, reason, sim) => ({ hits, reason, sim })
    let res = decide([], '', 0)
    if (fn && pool.length) {
      res = decide(pool.filter((r) => norm(r.title).startsWith(fn)), '文案前缀精确', 1)
      if (!res.hits.length) {
        const inc = pool.filter((r) => norm(r.title).includes(fn))
        if (inc.length) res = decide(inc, '文案片段包含', 1)
      }
      if (!res.hits.length && fn.length >= 8) {
        const k12 = fn.slice(0, 12)
        const sub = pool.filter((r) => norm(r.title).includes(k12))
        if (sub.length) res = decide(sub, '前12字兜底', 0.9)
      }
      if (!res.hits.length && fn.length >= 10) {
        let best = null
        for (const r of pool) {
          const s = similarity(fn, r.title)
          if (!best || s > best.s) best = { r, s }
        }
        if (best && best.s >= SIM_MIN) res = decide([best.r], '相似度', best.s)
      }
    }
    let nickMismatch = false
    if (!res.hits.length && fn && !pool.length) {
      const all = dbRows.filter((r) => norm(r.title).startsWith(fn) || norm(r.title).includes(fn))
      if (all.length) {
        res = decide(all, '昵称不一致-文案命中', 1)
        nickMismatch = true
      }
    }
    const plans = []
    for (const h of res.hits) {
      const k = h.planId + '|' + (h.planName || '').trim()
      if (!plans.some((p) => p[0] === h.planId)) plans.push([h.planId, (h.planName || '').trim()])
    }
    const when = res.hits.length ? res.hits.map((h) => h.addTime).sort()[0].replace('T', ' ').slice(0, 19) : ''
    const sameProduct = pool.filter((r) => norm(r.title) !== norm(row.frag)).length
    let clue = ''
    if (!res.hits.length) {
      clue = pool.length
        ? '同号有 ' + pool.length + ' 条记录，但都不是这条' + (sameProduct ? '' : '')
        : '库里没有该号的任何加投记录'
    }
    out.push({
      ...row,
      verdict: res.hits.length ? '已添加' : '未添加',
      reason: res.reason || '',
      sim: res.hits.length ? Number(res.sim.toFixed(2)) : 0,
      nickMismatch,
      plans,
      when,
      hitTitle: res.hits.length ? res.hits[0].title : '',
      poolSize: pool.length,
      clue,
    })
  }
  return out
}

/* -------------------------------------------------------------- 输出报表 */

function buildSheets(matched, meta) {
  const head = ['行号', '日期', '达人昵称', '带货产品', '品牌', '视频文案片段', '核对结论', '匹配依据', '相似度', '命中计划ID', '命中计划名称', '添加时间', '库内命中标题', '备注']
  const rows = [head]
  const styles = {}
  matched.forEach((m, i) => {
    rows.push([
      m.row, m.date, m.nick, m.product, m.brand, m.frag, m.verdict, m.reason,
      m.sim ? m.sim.toFixed(2) : '', m.plans.map((p) => p[0]).join(','), m.plans.map((p) => p[1]).join(' / '),
      m.when, m.hitTitle, m.nickMismatch ? '昵称与库内不一致，请核对' : m.clue,
    ])
    if (m.verdict === '已添加') styles[i + 1] = { 6: 'green' }
    else styles[i + 1] = { 6: 'red' }
  })
  const missing = [['行号', '日期', '达人昵称', '带货产品', '视频文案片段', '备注']]
  for (const m of matched) if (m.verdict !== '已添加') missing.push([m.row, m.date, m.nick, m.product, m.frag, m.clue])
  const stat = [['维度', '取值', '已添加', '未添加', '合计']]
  const group = (keyFn) => {
    const g = new Map()
    for (const m of matched) {
      const k = keyFn(m)
      if (!g.has(k)) g.set(k, { y: 0, n: 0 })
      g.get(k)[m.verdict === '已添加' ? 'y' : 'n']++
    }
    return [...g.entries()].sort((a, b) => (b[1].y + b[1].n) - (a[1].y + a[1].n))
  }
  const add = (dim, entries) => {
    for (const [k, v] of entries) stat.push([dim, k, v.y, v.n, v.y + v.n])
  }
  add('带货产品', group((m) => m.product || '(空)'))
  add('日期', group((m) => m.date))
  add('品牌', group((m) => m.brand || '(空)'))
  const y = matched.filter((m) => m.verdict === '已添加').length
  stat.push(['总计', '全部', y, matched.length - y, matched.length])
  return [
    { name: '核对结果', header: true, freeze: true, filter: true, widths: [6, 12, 20, 14, 8, 46, 12, 18, 8, 20, 34, 20, 46, 34], rows, cellStyles: styles },
    { name: '未添加清单', header: true, freeze: true, widths: [6, 12, 20, 14, 60, 40], rows: missing },
    { name: '统计', header: true, freeze: true, widths: [12, 20, 12, 12, 10], rows: stat },
  ]
}

/* -------------------------------------------------------------------- CLI */

async function main() {
  const argv = process.argv.slice(2)
  const cmd = argv[0]
  const input = argv[1]
  if (!cmd || !input || !['check', 'report'].includes(cmd)) {
    console.log('用法: node align.mjs check|report <对齐表.xlsx> [--out=OUT.xlsx] [--json=OUT.json] [--records=DIR] [--db=db.json] [--exclude=SUBSTR] [--sim=0.72]')
    process.exitCode = 2
    return
  }
  const t0 = Date.now()
  const excludes = flags(argv, 'exclude')
  const dbPathArg = flags(argv, 'db')[0]
  let dbRows
  if (dbPathArg && existsSync(dbPathArg)) {
    dbRows = JSON.parse(readFileSync(dbPathArg, 'utf8')).rows
  } else {
    dbRows = loadRecords({ dirs: recordDirs(argv), excludes }).rows
  }
  const { rows } = readAlignSheet(input)
  const simMin = Number(flags(argv, 'sim')[0] || 0.72)
  const matched = matchRows(rows, dbRows, { simMin })
  const added = matched.filter((m) => m.verdict === '已添加').length
  const outXlsx = flags(argv, 'out')[0] || (cmd === 'check' ? qcWorkdir() + '/align/对齐核对结果-' + new Date().toISOString().slice(0, 10) + '.xlsx' : '')
  const outJson = flags(argv, 'json')[0]
  if (cmd === 'check' && outXlsx) {
    const sheets = buildSheets(matched, {})
    writeXlsx(outXlsx, sheets)
    console.log('ALIGN-XLSX ' + outXlsx)
  }
  if (outJson) {
    writeFileSync(outJson, JSON.stringify({ generatedAt: new Date().toISOString(), dbRows: dbRows.length, rows: matched }, null, 1), 'utf8')
    console.log('ALIGN-JSON ' + outJson)
  }
  const byReason = new Map()
  for (const m of matched) if (m.verdict === '已添加') byReason.set(m.reason, (byReason.get(m.reason) || 0) + 1)
  console.log('ALIGN rows=' + matched.length + ' added=' + added + ' missing=' + (matched.length - added) + ' db=' + dbRows.length + ' ms=' + (Date.now() - t0))
  console.log('ALIGN-REASONS ' + [...byReason.entries()].map(([k, v]) => k + ':' + v).join(' '))
  const byProduct = new Map()
  for (const m of matched) {
    const k = m.product || '(空)'
    if (!byProduct.has(k)) byProduct.set(k, { y: 0, n: 0 })
    byProduct.get(k)[m.verdict === '已添加' ? 'y' : 'n']++
  }
  console.log('ALIGN-PRODUCT ' + [...byProduct.entries()].map(([k, v]) => k + ':' + v.y + '/' + v.n).join(' '))
}

if (import.meta.url === 'file:///' + process.argv[1].replace(/\\/g, '/')) main().catch((e) => { console.error('ALIGN-ERR ' + e.message); process.exitCode = 1 })
