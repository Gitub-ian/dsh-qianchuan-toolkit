/**
 * db.mjs — 「新素材加投历史记录」本地数据库。
 *
 * 数据源：newmat 每次跑完写出的 records-<aavid>.csv（走素材添加流程的加投记录）。
 * 命令：
 *   node db.mjs build [--records=DIR[,DIR...]] [--out=DIR] [--exclude=SUBSTR ...]
 *   node db.mjs stats [--out=DIR]
 *
 * 产物：<out>/db.json（去重后的记录数组 + 元信息），默认 out = $QC_WORKDIR/align。
 * 依赖：只读文件，零第三方依赖。
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, basename, resolve } from 'node:path'

export function qcWorkdir() {
  return process.env.QC_WORKDIR || process.cwd()
}

/** 极简 CSV 解析（支持双引号包裹、"" 转义、CRLF）。 */
export function parseCsv(text) {
  const s = text.replace(/^\uFEFF/, '')
  const rows = []
  let field = ''
  let row = []
  let inQ = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++ } else inQ = false
      } else field += ch
    } else if (ch === '"') {
      inQ = true
    } else if (ch === ',') {
      row.push(field); field = ''
    } else if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = ''
    } else if (ch !== '\r') {
      field += ch
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

/** 文案归一化：去掉空白与 #（全角/半角），用于跨来源比对。 */
export function norm(s) {
  return String(s == null ? '' : s).replace(/[\s\u3000#＃]+/g, '')
}

/** 昵称归一化：去空白、去开头 @、去结尾 ~。 */
export function normNick(s) {
  return String(s == null ? '' : s).replace(/\s+/g, '').replace(/^@+/, '').replace(/[~～]+$/, '')
}

function argList(argv, name) {
  return argv.filter((a) => a.startsWith('--' + name + '=')).map((a) => a.slice(name.length + 3))
}

export function recordDirs(argv = []) {
  const dirs = []
  for (const v of argList(argv, 'records')) for (const p of v.split(',')) if (p.trim()) dirs.push(resolve(p.trim()))
  if (!dirs.length) dirs.push(join(qcWorkdir(), 'newmat'))
  return dirs
}

export function loadRecords(opts = {}) {
  const dirs = opts.dirs || recordDirs([])
  const excludes = opts.excludes || []
  const rows = []
  const sources = []
  for (const dir of dirs) {
    if (!existsSync(dir)) continue
    for (const f of readdirSync(dir)) {
      if (!/^records-.*\.csv$/i.test(f)) continue
      const p = join(dir, f)
      sources.push(p)
      const table = parseCsv(readFileSync(p, 'utf8'))
      if (!table.length) continue
      const head = table[0].map((h) => h.trim())
      const idx = Object.fromEntries(head.map((h, i) => [h, i]))
      for (const r of table.slice(1)) {
        if (!r.length || r.every((x) => !x)) continue
        const rec = {
          addTime: (r[idx.time] || '').trim(),
          planId: (r[idx.planId] || '').trim(),
          planName: (r[idx.planName] || '').trim(),
          aweme: (r[idx.aweme] || '').trim(),
          title: (r[idx.title] || '').trim(),
          publishTime: (r[idx.publishTime] || '').trim(),
          mode: (r[idx.mode] || '').trim(),
        }
        if (!rec.title || !rec.aweme) continue
        if (excludes.some((e) => e && rec.addTime.includes(e))) continue
        rec.src = basename(p)
        rows.push(rec)
      }
    }
  }
  // 去重：同一计划 + 同号 + 同标题 + 同发布时间 视为同一条
  const seen = new Set()
  const uniq = []
  let dup = 0
  for (const r of rows) {
    const k = [r.planId, normNick(r.aweme), norm(r.title), r.publishTime].join('|')
    if (seen.has(k)) { dup++; continue }
    seen.add(k)
    uniq.push(r)
  }
  return { rows: uniq, sources, dup, raw: rows.length }
}

export function dbPath(argv = []) {
  const out = argList(argv, 'out')[0]
  return join(out ? resolve(out) : join(qcWorkdir(), 'align'), 'db.json')
}

function main() {
  const argv = process.argv.slice(2)
  const cmd = argv[0]
  const outDir = (() => {
    const v = argList(argv, 'out')[0]
    return v ? resolve(v) : join(qcWorkdir(), 'align')
  })()
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true })
  const excludes = argList(argv, 'exclude')
  if (cmd === 'build' || cmd === 'stats') {
    const t0 = Date.now()
    const { rows, sources, dup, raw } = loadRecords({ dirs: recordDirs(argv), excludes })
    const db = { builtAt: new Date().toISOString(), sources, raw, dup, count: rows.length, rows }
    const p = join(outDir, 'db.json')
    writeFileSync(p, JSON.stringify(db, null, 1), 'utf8')
    const plans = new Set(rows.map((r) => r.planId))
    const nicks = new Set(rows.map((r) => normNick(r.aweme)))
    console.log('DB-BUILD files=' + sources.length + ' raw=' + raw + ' rows=' + rows.length + ' dup=' + dup + ' plans=' + plans.size + ' awemes=' + nicks.size + ' ms=' + (Date.now() - t0))
    console.log('DB-PATH ' + p)
    if (cmd === 'stats') {
      const byPlan = new Map()
      for (const r of rows) byPlan.set(r.planId, (byPlan.get(r.planId) || 0) + 1)
      const top = [...byPlan.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
      console.log('TOP-PLANS ' + top.map(([id, n]) => id + ':' + n).join(' '))
      const times = rows.map((r) => r.addTime).filter(Boolean).sort()
      console.log('TIME-RANGE ' + (times[0] || '-') + ' .. ' + (times[times.length - 1] || '-'))
      for (const s of sources) {
        try { console.log('SRC ' + basename(s) + ' ' + statSync(s).size + 'B') } catch {}
      }
    }
    return
  }
  console.log('用法: node db.mjs build|stats [--records=DIR] [--out=DIR] [--exclude=SUBSTR]')
  process.exitCode = 2
}

if (import.meta.url === 'file:///' + process.argv[1].replace(/\\/g, '/')) main()
