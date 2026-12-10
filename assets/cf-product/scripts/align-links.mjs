/**
 * align-links.mjs — 素材上传对齐查验（按视频ID精确比对）。
 *
 * 用法：
 *   node align-links.mjs check <对齐表.xlsx> [--out=OUT.xlsx] [--json=OUT.json]
 *                              [--matlib=DIR] [--cache=FILE] [--timeout=15000] [--no-fetch]
 *
 * 判据：把对齐表里的抖音分享短链（v.douyin.com/xxx）解析成真实视频ID（aweme id），
 *       再与 align/matlib/plan-*.json 里素材卡片的 vid 精确比对：
 *   命中且该卡 sel=1 -> 已添加
 *   命中但该卡 sel=0 -> 库里有但未勾选
 *   未命中           -> 未添加
 *   短链解析失败     -> 短链解析失败
 *
 * 短链解析结果缓存在 <工作区>/qc/links-cache.json，重复运行不再请求抖音。
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { readAlignSheet } from './align.mjs'
import { writeXlsx } from './xlsx.mjs'
import { qcWorkdir } from './db.mjs'

const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const SHORT_RE = /https?:\/\/v\.douyin\.com\/[A-Za-z0-9_-]+\/?/

function flags(argv, name) {
  return argv.filter((a) => a.startsWith('--' + name + '=')).map((a) => a.slice(name.length + 3))
}

/* ------------------------------------------------------------ 短链解析 */

export async function resolveShort(url, timeoutMs = 15000) {
  try {
    const r = await fetch(url, {
      redirect: 'manual',
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(timeoutMs),
    })
    const loc = r.headers.get('location') || ''
    let m = loc.match(/\/video\/(\d+)/) || loc.match(/[?&]modal_id=(\d+)/) || loc.match(/\/note\/(\d+)/)
    if (m) return { vid: m[1], via: 'redirect' }
    if (r.status === 200) {
      const t = await r.text()
      const m2 = t.match(/"aweme_id"\s*:\s*"(\d+)"/) || t.match(/\/video\/(\d+)/)
      if (m2) return { vid: m2[1], via: 'body' }
    }
    return { vid: null, err: 'status ' + r.status + ' loc=' + loc.slice(0, 120) }
  } catch (e) {
    return { vid: null, err: String((e && e.message) || e) }
  }
}

async function resolveAll(urls, { timeoutMs = 15000, cache, noFetch }) {
  const map = new Map()
  if (cache && existsSync(cache)) {
    try {
      const j = JSON.parse(readFileSync(cache, 'utf8'))
      for (const k of Object.keys(j)) map.set(k, j[k])
    } catch {}
  }
  const todo = [...new Set(urls)].filter((u) => u && !(map.get(u) && map.get(u).vid))
  let done = 0
  for (let i = 0; i < todo.length; i += 4) {
    const batch = todo.slice(i, i + 4)
    const res = await Promise.all(batch.map((u) => (noFetch ? Promise.resolve({ vid: null, err: 'no-fetch' }) : resolveShort(u, timeoutMs))))
    batch.forEach((u, k) => {
      map.set(u, { ...res[k], ts: Date.now() })
      done++
      console.log('LINK ' + (res[k].vid || 'FAIL') + ' ' + u + (res[k].err ? ' ' + res[k].err : ''))
    })
  }
  if (cache) {
    const obj = {}
    for (const [k, v] of map) obj[k] = v
    writeFileSync(cache, JSON.stringify(obj, null, 1), 'utf8')
  }
  return map
}

/* ----------------------------------------------------------- 素材库索引 */

export function loadMatlibVids(dir) {
  const byVid = new Map()
  let plans = 0
  let cards = 0
  if (!existsSync(dir)) return { byVid, plans, cards }
  for (const f of readdirSync(dir).filter((x) => /^plan-\d+\.json$/.test(x))) {
    let j
    try {
      j = JSON.parse(readFileSync(path.join(dir, f), 'utf8'))
    } catch {
      continue
    }
    plans++
    for (const a of j.awemes || []) {
      for (const c of a.cards || []) {
        const v = String(c.vid || '')
        if (!v) continue
        cards++
        if (!byVid.has(v)) byVid.set(v, [])
        byVid.get(v).push({
          plan: String(j.planId || ''),
          planName: String(j.planName || ''),
          nick: String(a.name || ''),
          title: String(c.title || ''),
          ct: Number(c.ct) || 0,
          sel: c.sel === 1 ? 1 : 0,
        })
      }
    }
  }
  return { byVid, plans, cards }
}

/* -------------------------------------------------------------- 主流程 */

export async function check(opts) {
  const { input, matlib, cache, timeoutMs, noFetch } = opts
  const { rows } = readAlignSheet(input)
  const urls = rows.map((r) => {
    const m = String(r.link || '').match(SHORT_RE)
    return m ? m[0] : ''
  })
  const resolved = await resolveAll(urls, { timeoutMs, cache, noFetch })
  const { byVid, plans, cards } = loadMatlibVids(matlib)
  const out = rows.map((r, i) => {
    const url = urls[i]
    const rec = (url && resolved.get(url)) || {}
    const vid = rec.vid ? String(rec.vid) : ''
    const hits = vid ? byVid.get(vid) || [] : []
    const sel = hits.filter((h) => h.sel === 1)
    let verdict
    let note = ''
    if (!url) verdict = '无短链'
    else if (!vid) verdict = '短链解析失败'
    else if (!hits.length) verdict = '未添加'
    else if (sel.length) verdict = '已添加'
    else verdict = '库里有但未勾选'
    if (hits.length > 1) note = '同一视频出现在 ' + hits.length + ' 张卡里'
    return {
      ...r,
      url,
      vid,
      verdict,
      note,
      plans: [...new Set(hits.map((h) => h.plan + ' ' + h.planName))],
      nicks: [...new Set(hits.map((h) => h.nick))],
      title: hits.length ? hits[0].title : '',
    }
  })
  const cnt = (v) => out.filter((x) => x.verdict === v).length
  console.log(
    'ALIGN-LINKS rows=' + out.length + ' added=' + cnt('已添加') + ' unsel=' + cnt('库里有但未勾选') +
      ' miss=' + cnt('未添加') + ' failed=' + cnt('短链解析失败') + ' plans=' + plans + ' vids=' + byVid.size + ' cards=' + cards,
  )
  return out
}

export function buildSheets(out) {
  const hdr = ['行号', '日期', '达人昵称', '带货产品', '视频ID', '判定', '计划ID', '计划名称', '素材标题', '分享短链', '备注']
  const rows = [hdr]
  const styles = {}
  out.forEach((r, i) => {
    const planIds = r.plans.map((p) => p.split(' ')[0]).join(',')
    const planNames = r.plans.map((p) => p.split(' ').slice(1).join(' ')).join(' / ')
    rows.push([r.row, r.date, r.nick, r.product, r.vid, r.verdict, planIds, planNames, String(r.title || '').slice(0, 80), r.url, r.note])
    if (r.verdict === '已添加') styles[i + 1] = { 5: 'green' }
    else if (r.verdict === '库里有但未勾选') styles[i + 1] = { 5: 'yellow' }
    else styles[i + 1] = { 5: 'red' }
  })
  const missing = [['行号', '日期', '达人昵称', '带货产品', '视频ID', '判定', '分享短链', '备注']]
  for (const r of out) if (r.verdict !== '已添加') missing.push([r.row, r.date, r.nick, r.product, r.vid, r.verdict, r.url, r.note])
  const stat = [['维度', '取值', '已添加', '库里有但未勾选', '未添加', '合计']]
  const group = (keyFn) => {
    const g = new Map()
    for (const r of out) {
      const k = keyFn(r)
      if (!g.has(k)) g.set(k, { y: 0, u: 0, n: 0 })
      const o = g.get(k)
      if (r.verdict === '已添加') o.y++
      else if (r.verdict === '库里有但未勾选') o.u++
      else o.n++
    }
    return [...g.entries()].sort((a, b) => b[1].y + b[1].u + b[1].n - (a[1].y + a[1].u + a[1].n))
  }
  for (const [k, v] of group((r) => r.product || '(空)')) stat.push(['带货产品', k, v.y, v.u, v.n, v.y + v.u + v.n])
  for (const [k, v] of group((r) => r.date || '(空)')) stat.push(['日期', k, v.y, v.u, v.n, v.y + v.u + v.n])
  const y = out.filter((r) => r.verdict === '已添加').length
  const u = out.filter((r) => r.verdict === '库里有但未勾选').length
  const f = out.filter((r) => r.verdict === '短链解析失败').length
  stat.push(['总计', '全部', y, u, out.length - y - u, out.length])
  if (f) stat.push(['总计', '其中短链解析失败', 0, 0, f, f])
  return [
    { name: '对齐明细', header: true, freeze: true, filter: true, widths: [6, 12, 20, 14, 21, 16, 22, 46, 60, 34, 24], rows, cellStyles: styles },
    { name: '未添加清单', header: true, freeze: true, widths: [6, 12, 20, 14, 21, 16, 34, 24], rows: missing },
    { name: '统计', header: true, freeze: true, widths: [12, 24, 12, 18, 10, 10], rows: stat },
  ]
}

/* ------------------------------------------------------------------ CLI */

async function main() {
  const argv = process.argv.slice(2)
  const cmd = argv[0]
  const input = argv[1]
  if (!cmd || !input || !['check', 'report'].includes(cmd)) {
    console.log('用法: node align-links.mjs check|report <对齐表.xlsx> [--out=OUT.xlsx] [--json=OUT.json] [--matlib=DIR] [--cache=FILE] [--timeout=15000] [--no-fetch]')
    process.exitCode = 2
    return
  }
  const W = qcWorkdir()
  const t0 = Date.now()
  const out = await check({
    input,
    matlib: flags(argv, 'matlib')[0] || path.join(W, 'align', 'matlib'),
    cache: flags(argv, 'cache')[0] || path.join(W, 'qc', 'links-cache.json'),
    timeoutMs: Number(flags(argv, 'timeout')[0] || 15000),
    noFetch: argv.includes('--no-fetch'),
  })
  const outXlsx = flags(argv, 'out')[0] || (cmd === 'check' ? path.join(W, 'align', '对齐核对-短链-' + new Date().toISOString().slice(0, 10) + '.xlsx') : '')
  if (cmd === 'check' && outXlsx) {
    writeXlsx(outXlsx, buildSheets(out))
    console.log('ALIGN-LINKS-XLSX ' + outXlsx)
  }
  const outJson = flags(argv, 'json')[0]
  if (outJson) {
    writeFileSync(outJson, JSON.stringify({ generatedAt: new Date().toISOString(), rows: out }, null, 1), 'utf8')
    console.log('ALIGN-LINKS-JSON ' + outJson)
  }
  console.log('ALIGN-LINKS ms=' + (Date.now() - t0))
}

const invoked = process.argv[1] && /align-links\.mjs$/.test(process.argv[1].replace(/\\/g, '/'))
if (invoked) {
  main().catch((e) => {
    console.log('ERR ' + ((e && e.message) || e))
    process.exitCode = 3
  })
}
