#!/usr/bin/env node
/**
 * align-add.mjs v1.0.0 — 定点补素材（对齐表 -> 定位计划 -> 只补那几条 -> 回写处理情况）
 *
 * 子命令：
 *   report  <对齐表.xlsx>   判定每行状态，出判定表（不改页面）
 *   apply   <对齐表.xlsx>   顺序执行「待补 / 待核」，每条计划×抖音号调一次 newmat，逐条复核
 *   back    <判定.json>     把 apply 结果合成回传表（处理情况四类 + 证据）
 *   plan    <对齐表.xlsx>   只打印执行计划（不改页面，给模型看要跑几条）
 *
 * 定位规则（用户 2026-12-10 定）：用「商品 × 抖音号」在在投计划里定位，不用「商品 × 负责人 최신」。
 * 判据与 copy/newmat 统一：黑名单永不勾；其余以对齐表为准（表里点了就是要补）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const SELF_DIR = path.dirname(fileURLToPath(import.meta.url))
const CF = process.env.ALIGN_ADD_SCRIPTS || SELF_DIR
const imp = (f) => import(pathToFileURL(path.join(CF, f)).href)

const { readAlignSheet } = await imp('align.mjs')
const { writeXlsx, readXlsx } = await imp('xlsx.mjs')
const selrule = await imp('selrule.mjs')
const { resolveShort } = await imp('align-links.mjs')

const W = process.env.QC_WORKDIR || process.cwd()
const argv = process.argv.slice(2)
const flag = (n) => {
  const a = argv.find((x) => x.indexOf('--' + n + '=') === 0)
  return a ? a.slice(n.length + 3) : ''
}
const has = (n) => argv.includes('--' + n)
const log = (...a) => console.log(a.join(' '))
const today = () => new Date().toISOString().slice(0, 10)

export const STD_PRODUCTS = ['水乳2.0', '水乳1.0', '绷带水2.0', '绷带油', '控油洁面', '唇精华', '防晒', '卸妆湿巾', '身体素颜喷雾', '祛痘精华']
const ALIAS = { '绷带水乳2.0': '水乳2.0', '绷带水乳1.0': '水乳1.0' }
const stripSym = (s) => String(s == null ? '' : s).replace(/[\s\u00a0()（）【】\[\]#＃·._\-]+/g, '').toLowerCase()

function stdProduct(s) {
  let t = String(s || '').trim()
  t = t.replace(/&.*$/, '').replace(/[-－—–].*$/, '').trim()
  const c = stripSym(t)
  if (ALIAS[c]) return ALIAS[c]
  for (const x of STD_PRODUCTS) if (c === stripSym(x)) return x
  for (const x of STD_PRODUCTS) {
    const cx = stripSym(x)
    if (c && (c.indexOf(cx) >= 0 || cx.indexOf(c) >= 0)) return x
  }
  return t || ''
}

export function parsePlanName(name) {
  const s = String(name || '')
  const parts = s.split(/\s*-{2,}\s*/).map((x) => x.trim()).filter(Boolean)
  const head = parts[0] || s
  const ownerM = head.match(/&\s*([^&]+)$/)
  const owner = ownerM ? ownerM[1].replace(/[（(].*$/, '').trim() : ''
  const dm = s.match(/(\d{4})\s*bmd/i) || s.match(/(\d{4})/)
  const gm = s.match(/(\d+)\s*组/)
  return { product: stdProduct(head), owner, mmdd: dm ? dm[1] : '', group: gm ? Number(gm[1]) : 0 }
}

const normAcct = (s) => String(s || '').replace(/[\s\u00a0]+/g, '').replace(/[（(].*$/, '').toLowerCase()

function readOwnerCol(xlsxPath) {
  const sheets = readXlsx(xlsxPath)
  const sh = sheets.find((x) => x.rows.length > 1) || sheets[0]
  if (!sh) return {}
  const head = (sh.rows[0] || []).map((h) => String(h || '').trim())
  const i = head.findIndex((h) => h.indexOf('负责人') >= 0)
  const owners = {}
  if (i >= 0) sh.rows.slice(1).forEach((r, k) => {
    const v = String((r || [])[i] || '').trim()
    if (v) owners[k + 2] = v
  })
  return owners
}

function loadLive(file) {
  let f = file
  if (!f) {
    const dir = path.join(W, 'align')
    const ls = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^plans-live-.*\.json$/.test(x)).sort() : []
    f = ls.length ? path.join(dir, ls[ls.length - 1]) : ''
  }
  if (!f || !fs.existsSync(f)) return { file: '', live: new Set(), all: new Map(), aavid: '' }
  const j = JSON.parse(fs.readFileSync(f, 'utf8'))
  const live = new Set()
  const all = new Map()
  for (const r of j.rows || []) {
    const text = String(r.text || '')
    const st = String(r.status || '').trim() || (/已暂停/.test(text) ? '已暂停' : (text.indexOf('投放中') >= 0 ? '投放中' : ''))
    const id = String(r.id || '')
    const name = String(r.name || '').trim() || text.split('ID：')[0].trim()
    all.set(id, { id, status: st, name, meta: parsePlanName(name) })
    if (st.indexOf('投放中') >= 0) live.add(id)
  }
  return { file: f, live, all, aavid: String(j.aavid || '') }
}

function loadMatlib(dir) {
  const byPlan = new Map()
  const byVid = new Map()
  if (!fs.existsSync(dir)) return { byPlan, byVid, plans: 0 }
  for (const f of fs.readdirSync(dir).filter((x) => /^plan-\d+\.json$/.test(x))) {
    let j
    try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) } catch { continue }
    const pid = String(j.planId || '')
    const name = String(j.planName || '')
    const meta = parsePlanName(name)
    const awemes = j.awemes || []
    byPlan.set(pid, { id: pid, name, meta, awemes, aavid: String(j.aavid || ''), syncedAt: String(j.syncedAt || '') })
    for (const a of awemes) {
      for (const c of a.cards || []) {
        const v = String(c.vid || '')
        if (!v) continue
        if (!byVid.has(v)) byVid.set(v, [])
        byVid.get(v).push({
          plan: pid, planName: name, acct: String(a.name || ''), uid: String(c.uid || ''),
          title: String(c.title || ''), ct: Number(c.ct) || 0, sel: c.sel === 1 ? 1 : 0,
        })
      }
    }
  }
  return { byPlan, byVid, plans: byPlan.size }
}

function loadProdMap() {
  const map = {}
  const dir = path.join(W, 'qc')
  if (!fs.existsSync(dir)) return map
  for (const f of fs.readdirSync(dir).filter((x) => /^params-\d+\.json$/.test(x))) {
    let j
    try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) } catch { continue }
    if (!j.productId) continue
    const m = parsePlanName(j.planName)
    if (m.product && !map[m.product]) map[m.product] = { productId: String(j.productId), productName: String(j.productName || '') }
  }
  return map
}

function loadRule() {
  const dir = path.join(W, 'align')
  const ls = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^whitelist-.*\.json$/.test(x)).sort() : []
  if (!ls.length) return { file: '', rule: null, days: 7 }
  const f = path.join(dir, ls[ls.length - 1])
  const j = JSON.parse(fs.readFileSync(f, 'utf8'))
  return { file: f, rule: selrule.loadRule(j), days: Number((j.rule && j.rule.recentDays) || 7) }
}

const loadJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return dflt } }
const saveJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, 1), 'utf8') }

function loadCache(file) {
  const m = new Map()
  if (file && fs.existsSync(file)) {
    const j = loadJson(file, {})
    for (const k of Object.keys(j)) m.set(k, j[k])
  }
  return m
}
function saveCache(file, m) {
  if (!file) return
  const o = {}
  for (const [k, v] of m) o[k] = v
  saveJson(file, o)
}

/* ---------------- 判定 ---------------- */
function judge(input, ctx) {
  const { vid, prod, owner, nick } = input
  const { live, mat, rule, days, nowS, pickByAcct } = ctx
  const out = { st: '', note: '', cls: '', target: null, evidence: '' }
  if (!vid) { out.st = '短链解析失败'; out.note = '该行没有可解析的 v.douyin.com 短链'; return out }
  const hits = mat.byVid.get(vid) || []
  const prodHits = hits.filter((h) => { const p = mat.byPlan.get(h.plan); return p && p.meta.product === prod })
  const liveProd = prodHits.filter((h) => live.live.size === 0 || live.live.has(h.plan))
  const addTarget = (rec) => {
    const p = mat.byPlan.get(rec.plan)
    out.target = {
      id: rec.plan, name: rec.planName, acct: rec.acct, uid: rec.uid,
      aavid: (live.all.get(rec.plan) || {}).aavid || (live.aavid || '') || (p ? p.aavid : ''),
      product: p ? p.meta.product : prod, owner: p ? p.meta.owner : '', mmdd: p ? p.meta.mmdd : '', group: p ? p.meta.group : 0,
      ct: rec.ct, title: rec.title, sel: rec.sel,
    }
  }
  if (liveProd.length) {
    const picked = liveProd.slice().sort((a, b) => {
      const A = mat.byPlan.get(a.plan).meta
      const B = mat.byPlan.get(b.plan).meta
      return (B.mmdd || '').localeCompare(A.mmdd || '') || (B.group - A.group) || (b.ct - a.ct)
    })
    const anySel = picked.some((h) => h.sel === 1)
    addTarget(anySel ? picked.find((h) => h.sel === 1) : picked[0])
    out.evidence = '卡在计划 ' + out.target.id + '，sel=' + (anySel ? 1 : 0) + '，ct=' + picked[0].ct
    if (anySel) { out.st = '已添加'; out.note = '在投计划里已勾选'; return out }
    const c = rule && rule.size ? selrule.classify(rule, picked[0].title, picked[0].ct) : { cls: 'none' }
    out.cls = c.cls
    if (c.cls === 'blk') { out.st = '黑名单跳过'; out.note = '黑名单（高消耗低ROI / 有消耗零ROI），统一口径永不勾'; return out }
    out.st = '待补'
    out.note = (picked[0].ct > 0 && nowS - picked[0].ct <= days * 86400 ? '近' + days + '天' : '非近期') + (c.cls === 'wl' ? '+白名单' : '')
    if (picked.length > 1) out.note += '；同商品同号在投 ' + picked.length + ' 条，取最新 ' + out.target.mmdd + (out.target.group ? '-' + out.target.group + '组' : '')
    return out
  }
  // 库里没有这张卡：按 商品 × 抖音号 找在投计划
  const found = pickByAcct(prod, nick)
  if (found.plan) {
    out.target = { id: found.plan.id, name: found.plan.name, acct: found.acct, uid: '', aavid: found.plan.aavid, product: found.plan.meta.product, owner: found.plan.meta.owner, mmdd: found.plan.meta.mmdd, group: found.plan.meta.group, ct: 0, title: '', sel: 0 }
    if (found.inPlan) { out.st = '待核'; out.note = '该抖音号已在该计划里，但库里还没这张卡（可能素材未同步），执行时实时确认' }
    else { out.st = '需手动：计划里加抖音号'; out.note = '该计划抖音号清单里没有 ' + nick + '，需先编辑计划加号（用户手动）' }
    out.evidence = '按 商品×抖音号 命中计划 ' + found.plan.id
    return out
  }
  const ownerPlan = pickByAcct(prod, null, owner)
  if (ownerPlan.plan) {
    out.target = { id: ownerPlan.plan.id, name: ownerPlan.plan.name, acct: '', uid: '', aavid: ownerPlan.plan.aavid, product: ownerPlan.plan.meta.product, owner: ownerPlan.plan.meta.owner, mmdd: ownerPlan.plan.meta.mmdd, group: ownerPlan.plan.meta.group, ct: 0, title: '', sel: 0 }
    out.st = '需手动：计划里加抖音号'
    out.note = '商品×负责人在投计划 ' + ownerPlan.plan.id + ' 里没有该抖音号（或该计划无抖音号台账），需先加号'
    out.evidence = '库无该卡；按 商品×负责人 命中 ' + ownerPlan.plan.id
    return out
  }
  if (prodHits.length) { out.st = '需人工-商品不匹配'; out.note = '该视频只在其他商品/暂停计划里'; return out }
  out.st = '需手动：计划里加抖音号'
  out.note = '商品 ' + prod + ' 下找不到含该抖音号的在投计划（可能整条商品都没有在投计划）'
  return out
}

/* ---------------- report ---------------- */
async function runReport(input) {
  const t0 = Date.now()
  const owners = readOwnerCol(input)
  const { rows } = readAlignSheet(input)
  const matlibDir = flag('matlib') || path.join(W, 'align', 'matlib')
  const cacheF = flag('cache') || path.join(W, 'qc', 'links-cache.json')
  const outXlsx = flag('out') || path.join(W, 'align', '定点补素材-判定-' + today() + '.xlsx')
  const outJson = flag('json') || path.join(W, 'align', '定点补素材-判定-' + today() + '.json')
  const live = loadLive(flag('plans'))
  const mat = loadMatlib(matlibDir)
  const prodMap = loadProdMap()
  const { file: wlFile, rule, days: dfltDays } = loadRule()
  const days = Number(flag('days') || dfltDays)
  const nowS = Math.floor(Date.now() / 1000)

  const pickByAcct = (prod, nick, owner) => {
    const cands = []
    for (const p of mat.byPlan.values()) {
      if (live.live.size && !live.live.has(p.id)) continue
      if (p.meta.product !== prod) continue
      if (nick) {
        const hit = p.awemes.find((a) => normAcct(a.name) === normAcct(nick) || normAcct(a.name).indexOf(normAcct(nick)) >= 0)
        if (hit) cands.push({ plan: p, acct: String(hit.name || ''), inPlan: true, w: 2 })
      } else if (owner) {
        if (p.meta.owner && stripSym(p.meta.owner) !== stripSym(owner)) continue
        cands.push({ plan: p, acct: '', inPlan: false, w: 1 })
      }
    }
    cands.sort((a, b) => (b.w - a.w) || (b.plan.meta.mmdd || '').localeCompare(a.plan.meta.mmdd || '') || (b.plan.meta.group - a.plan.meta.group))
    return cands[0] || { plan: null }
  }

  const SHORT_RE = /https?:\/\/v\.douyin\.com\/[A-Za-z0-9_\-]+\/?/
  const urls = rows.map((r) => { const m = String(r.link || '').match(SHORT_RE); return m ? m[0] : '' })
  const cache = loadCache(cacheF)
  const todo = [...new Set(urls)].filter((u) => u && !(cache.get(u) && cache.get(u).vid))
  if (!has('no-fetch') && todo.length) {
    for (let i = 0; i < todo.length; i += 4) {
      const batch = todo.slice(i, i + 4)
      const res = await Promise.all(batch.map((u) => resolveShort(u, 15000)))
      batch.forEach((u, k) => cache.set(u, { vid: res[k].vid, err: res[k].err, via: res[k].via, ts: Date.now() }))
    }
    saveCache(cacheF, cache)
  }
  log('LINKS cached=' + cache.size + ' fetched=' + todo.length + ' ms=' + (Date.now() - t0))

  const ctx = { live, mat, rule, days, nowS, pickByAcct }
  const out = rows.map((r, i) => {
    const url = urls[i]
    const vid = url && cache.get(url) ? String(cache.get(url).vid || '') : ''
    const owner = owners[r.row] || ''
    const prod = stdProduct(r.product)
    const j = judge({ vid, prod, owner, nick: r.nick, ...ctx }, ctx)
    return {
      row: r.row, date: r.date, nick: r.nick, owner, product: prod, productRaw: r.product,
      productId: (prodMap[prod] || {}).productId || '', vid, url,
      st: j.st, cls: j.cls, note: j.note, evidence: j.evidence, target: j.target,
    }
  })
  return finishReport(out, { outXlsx, outJson, mat, live, rule, days, wlFile, matlibDir, input })
}

function finishReport(out, meta) {
  const cnt = (v) => out.filter((x) => x.st === v).length
  log('ALIGN-ADD rows=' + out.length + ' 已添加=' + cnt('已添加') + ' 待补=' + cnt('待补') + ' 待核=' + cnt('待核') +
    ' 黑名单=' + cnt('黑名单跳过') + ' 未就绪/未勾=' + (cnt('素材未就绪，需手动') + cnt('未勾上（卡片在但点不动）')) +
    ' 需加号=' + cnt('需手动：计划里加抖音号') + ' 商品不符=' + cnt('需人工-商品不匹配') + ' 解析失败=' + cnt('短链解析失败'))
  log('CONTEXT plans=' + meta.mat.plans + ' live=' + meta.live.live.size + ' rule=' + (meta.rule && meta.rule.size ? 'ok:' + meta.rule.size : 'EMPTY') + ' days=' + meta.days + ' aavid=' + (meta.live.aavid || '-'))

  const hdr = ['行号', '日期', '达人昵称', '负责人', '带货产品', '商品ID', '视频ID', '判定', '判据', '目标计划ID', '目标计划名', '目标抖音号', '抖音号UID', '短链', '证据/备注']
  const rowsOut = [hdr]
  const styles = {}
  const COL = { '已添加': 'green', '待补': 'yellow', '待核': 'yellow' }
  out.forEach((r, i) => {
    rowsOut.push([r.row, r.date, r.nick, r.owner, r.product, r.productId, r.vid, r.st, r.cls,
      r.target ? r.target.id : '', r.target ? r.target.name : '', r.target ? r.target.acct : '',
      r.target ? r.target.uid : '', r.url, (r.evidence ? r.evidence + '；' : '') + r.note])
    styles[i + 1] = { 8: COL[r.st] || 'red' }
  })
  const groups = new Map()
  for (const r of out) {
    if (r.st !== '待补' && r.st !== '待核') continue
    if (!r.target || !r.target.id) continue
    const k = r.target.id + '|' + (r.target.acct || r.nick)
    if (!groups.has(k)) {
      groups.set(k, { plan: r.target.id, name: r.target.name, acct: r.target.acct || r.nick, aavid: r.target.aavid || meta.live.aavid, rows: [] })
    }
    groups.get(k).rows.push({ row: r.row, vid: r.vid, nick: r.nick, st: r.st })
  }
  const rowsNeed = [['序号', '目标计划ID', '计划名', '抖音号', '待补条数', '视频ID', '达人', '产品', '状态']]
  let gi = 0
  for (const g of groups.values()) {
    gi++
    g.rows.forEach((r, k) => rowsNeed.push([k === 0 ? gi : '', k === 0 ? g.plan : '', k === 0 ? g.name : '', k === 0 ? g.acct : '', k === 0 ? g.rows.length : '', r.vid, r.nick, '', r.st]))
  }
  const manual = [['行号', '达人昵称', '负责人', '产品', '视频ID', '判定', '备注', '短链']]
  for (const r of out) {
    if (r.st === '待补' || r.st === '已添加' || r.st === '待核') continue
    manual.push([r.row, r.nick, r.owner, r.product, r.vid, r.st, r.note, r.url])
  }
  const bucket = (r) => r.st === '已添加' ? 0 : (r.st === '待补' || r.st === '待核') ? 1 : (r.st === '黑名单跳过') ? 2 : 3
  const stat = [['维度', '取值', '已添加', '待补', '黑名单', '需人工', '合计']]
  const agg = (keyFn) => {
    const m = new Map()
    for (const r of out) {
      const k = keyFn(r) || '(空)'
      if (!m.has(k)) m.set(k, [0, 0, 0, 0])
      m.get(k)[bucket(r)]++
    }
    return [...m.entries()].sort((a, b) => (b[1][0] + b[1][1] + b[1][2] + b[1][3]) - (a[1][0] + a[1][1] + a[1][2] + a[1][3]))
  }
  for (const [k, v] of agg((r) => r.product)) stat.push(['产品', k, v[0], v[1], v[2], v[3], v[0] + v[1] + v[2] + v[3]])
  for (const [k, v] of agg((r) => r.owner)) stat.push(['负责人', k, v[0], v[1], v[2], v[3], v[0] + v[1] + v[2] + v[3]])
  const tot = out.reduce((a, r) => { a[bucket(r)]++; return a }, [0, 0, 0, 0])
  stat.push(['总计', '全部', tot[0], tot[1], tot[2], tot[3], out.length])

  writeXlsx(meta.outXlsx, [
    { name: '对齐明细', header: true, freeze: true, filter: true, widths: [6, 11, 18, 10, 13, 20, 21, 18, 8, 20, 42, 18, 20, 30, 52], rows: rowsOut, cellStyles: styles },
    { name: '待补清单', header: true, freeze: true, widths: [6, 20, 42, 18, 8, 21, 18, 13, 12], rows: rowsNeed },
    { name: '需人工', header: true, freeze: true, widths: [6, 18, 10, 13, 21, 26, 46, 30], rows: manual },
    { name: '统计', header: true, freeze: true, widths: [10, 20, 10, 8, 10, 10, 8], rows: stat },
  ])
  log('OUT ' + meta.outXlsx)
  saveJson(meta.outJson, {
    generatedAt: new Date().toISOString(), input: meta.input, liveFile: meta.live.file, wlFile: meta.wlFile,
    days: meta.days, plans: meta.mat.plans, groups: [...groups.values()], rows: out,
  })
  log('JSON ' + meta.outJson)
  log('GROUPS ' + groups.size + ' 条计划×抖音号，' + [...groups.values()].reduce((a, g) => a + g.rows.length, 0) + ' 条素材')
  return { outXlsx: meta.outXlsx, outJson: meta.outJson, rows: out, groups: [...groups.values()] }
}

/* ---------------- apply ---------------- */
function runNewmat(group, days, logFile) {
  const acctArg = '--acct=' + group.acct
  const args = [path.join(CF, 'newmat.mjs'), 'apply', String(group.aavid), '--days=' + days, '--plan=' + group.plan, acctArg, '--force']
  log('RUN plan=' + group.plan + ' acct=' + group.acct + ' aavid=' + group.aavid)
  const t0 = Date.now()
  const r = spawnSync(process.execPath, args, { cwd: W, encoding: 'utf8', timeout: 6 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 })
  const out = String(r.stdout || '') + String(r.stderr || '')
  const sec = Math.round((Date.now() - t0) / 1000)
  try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, '\n=== ' + new Date().toISOString() + ' plan=' + group.plan + ' acct=' + group.acct + ' rc=' + r.status + ' sec=' + sec + '\n' + out, 'utf8') } catch {}
  log('DONE plan=' + group.plan + ' acct=' + group.acct + ' rc=' + r.status + ' sec=' + sec)
  return { out, rc: r.status, sec }
}

function parseNewmat(out) {
  const s = String(out || '')
  const miss = /ACCT-MISS/.test(s)
  const read = s.match(/ACCT-READ\s+(.+?)\s+cards=(\d+)/)
  const sel = s.match(/ACCT-SEL\s+(.+?)\s+clicked=(\d+)\s+counter=(\d+)\s+failed=(\d+)/)
  const timeout = /WAIT-DRAWER timeout|单条计划超时|ETIMEDOUT/i.test(s)
  return {
    miss,
    cards: read ? Number(read[2]) : -1,
    clicked: sel ? Number(sel[2]) : -1,
    failed: sel ? Number(sel[4]) : -1,
    timeout,
    submitted: /SUBMIT \d+/.test(s),
    popupClosed: /POPUP-CLOSED 1/.test(s),
  }
}

async function runApply(input) {
  const rep = await runReport(input)
  const stateF = flag('state') || path.join(W, 'align', 'align-add-state.json')
  const state = loadJson(stateF, { rows: {} })
  const logFile = flag('log') || path.join(W, 'newmat', 'align-add-' + today() + '.log')
  const onlyRows = flag('only') ? new Set(flag('only').split(',').map((x) => Number(x.trim()))) : null
  const limit = Number(flag('limit') || 0)
  const dry = has('dry-run')

  let groups = rep.groups
  if (onlyRows) groups = groups.filter((g) => g.rows.some((r) => onlyRows.has(r.row)))
  if (limit > 0) groups = groups.slice(0, limit)
  log('APPLY groups=' + groups.length + (dry ? ' DRY-RUN' : '') + ' log=' + logFile)
  if (dry) { groups.forEach((g) => log('  - ' + g.plan + ' ' + g.name + ' | ' + g.acct + ' | ' + g.rows.length + ' 条')); return { dry: true, groups } }

  let i = 0
  for (const g of groups) {
    i++
    log('[' + i + '/' + groups.length + '] ' + g.plan + ' ' + g.acct)
    if (!g.aavid) { log('  SKIP 无账户ID'); continue }
    const r = runNewmat(g, Number(flag('days') || 7), logFile)
    const p = parseNewmat(r.out)
    let st = '未勾上（卡片在但点不动）'
    let note = 'newmat rc=' + r.rc + ' sec=' + r.sec
    if (p.miss) { st = '需手动：计划里加抖音号'; note = 'ACCT-MISS：该抖音号不在计划 ' + g.plan + ' 的抖音号列表' }
    else if (p.timeout) { st = '超时'; note = '单条计划超时（' + r.sec + 's），可关标签重开后重跑' }
    else if (p.cards === 0) { st = '素材未就绪，需手动'; note = '该抖音号 cards=0，平台还没这张素材' }
    else if (p.clicked > 0) { st = '已勾选（待复核）'; note = 'ACCT-SEL clicked=' + p.clicked + ' failed=' + p.failed }
    // 复核：读素材库
    const planF = path.join(W, 'align', 'matlib', 'plan-' + g.plan + '.json')
    let verified = null
    if (fs.existsSync(planF)) {
      const j = loadJson(planF, null)
      if (j) {
        verified = []
        for (const row of g.rows) {
          let sel = null
          for (const a of j.awemes || []) {
            for (const c of a.cards || []) if (String(c.vid) === String(row.vid)) sel = c.sel === 1 ? 1 : 0
          }
          verified.push({ vid: row.vid, sel })
        }
        const allSel = verified.every((v) => v.sel === 1)
        if (allSel) { st = '已添加'; note = '素材库复核 sel=1' }
        else if (verified.some((v) => v.sel === 0)) { st = '待补'; note = '卡片在但未勾上（复核 sel=0）' }
      }
    }
    for (const row of g.rows) {
      state.rows[String(row.vid) + '@' + g.plan] = {
        vid: row.vid, plan: g.plan, planName: g.name, acct: g.acct, row: row.row,
        status: st, note, at: new Date().toISOString(), log: path.basename(logFile),
      }
    }
    saveJson(stateF, { updatedAt: new Date().toISOString(), rows: state.rows })
    log('  => ' + st + ' (' + note + ')')
  }
  const stat = {}
  for (const k of Object.keys(state.rows)) stat[state.rows[k].status] = (stat[state.rows[k].status] || 0) + 1
  log('APPLY-STATE ' + JSON.stringify(stat))
  log('STATE ' + stateF)
  return { groups: groups.length, state: stateF, stat }
}

/* ---------------- back（回传表） ---------------- */
function runBack(repJson) {
  const rep = loadJson(repJson, null)
  if (!rep) throw new Error('读不到判定 JSON: ' + repJson)
  const state = loadJson(flag('state') || path.join(W, 'align', 'align-add-state.json'), { rows: {} })
  const FOUR = ['已添加', '素材未就绪，需手动', '需手动：计划里加抖音号', '未勾上（卡片在但点不动）']
  const mapped = rep.rows.map((r) => {
    const key = String(r.vid) + '@' + (r.target ? r.target.id : '')
    const s = state.rows[key]
    let final = r.st
    let note = r.note
    if (s) { final = s.status; note = (s.note || '') + '（' + String(s.at || '').slice(0, 16).replace('T', ' ') + '）' }
    let bucket = '其他'
    if (final === '已添加') bucket = '已添加'
    else if (final === '待补' || final === '待核' || final === '已勾选（待复核）') bucket = '未执行/待复核'
    else if (final === '黑名单跳过' || final === '规则外跳过') bucket = final
    else if (final === '素材未就绪，需手动' || final === '超时') bucket = final === '超时' ? '超时' : '素材未就绪，需手动'
    else if (final === '需手动：计划里加抖音号') bucket = '需手动：计划里加抖音号'
    else if (final.indexOf('未勾上') === 0) bucket = '未勾上（卡片在但点不动）'
    else bucket = '需人工：' + final
    return { ...r, final, finalNote: note, bucket, stateAt: s ? s.at : '', log: s ? s.log : '' }
  })
  const hdr = ['行号', '处理情况', '达人昵称', '负责人', '产品', '商品ID', '视频ID', '目标计划ID', '目标计划名', '抖音号', '短链', '说明/证据', '处理时间']
  const rowsOut = [hdr]
  const order = ['已添加', '素材未就绪，需手动', '需手动：计划里加抖音号', '未勾上（卡片在但点不动）', '未执行/待复核', '超时', '黑名单跳过', '规则外跳过']
  const rank = (b) => { const i = order.findIndex((x) => b === x || b.indexOf(x) === 0); return i < 0 ? 99 : i }
  mapped.sort((a, b) => rank(a.bucket) - rank(b.bucket) || a.row - b.row)
  for (const r of mapped) {
    rowsOut.push([r.row, r.bucket, r.nick, r.owner, r.product, r.productId, r.vid, r.target ? r.target.id : '',
      r.target ? r.target.name : '', r.target ? r.target.acct : '', r.url,
      (r.evidence ? r.evidence + '；' : '') + r.finalNote, r.stateAt ? String(r.stateAt).slice(0, 16).replace('T', ' ') : ''])
  }
  const manual = [['行号', '处理情况', '达人昵称', '产品', '视频ID', '目标计划ID', '说明', '短链']]
  for (const r of mapped) if (r.bucket !== '已添加') manual.push([r.row, r.bucket, r.nick, r.product, r.vid, r.target ? r.target.id : '', r.finalNote, r.url])
  const cnt = (b) => mapped.filter((r) => r.bucket === b).length
  const stat = [['处理情况', '条数', '要不要你做']]
  stat.push(['已添加', cnt('已添加'), '不用管'])
  stat.push(['素材未就绪，需手动', cnt('素材未就绪，需手动'), '隔时重跑或人工看'])
  stat.push(['需手动：计划里加抖音号', cnt('需手动：计划里加抖音号'), '先编辑计划加抖音号，再加素材'])
  stat.push(['未勾上（卡片在但点不动）', cnt('未勾上（卡片在但点不动）'), '手点或下次批量再试'])
  stat.push(['未执行/待复核', cnt('未执行/待复核'), '还没跑 apply，或勾了但库未刷新'])
  if (cnt('超时')) stat.push(['超时', cnt('超时'), '关标签重开后重跑'])
  stat.push(['黑名单跳过', cnt('黑名单跳过'), '口径：永不勾'])
  const outX = flag('out') || repJson.replace(/\.json$/, '') + '-回传-' + today() + '.xlsx'
  writeXlsx(outX, [
    { name: '回写明细', header: true, freeze: true, filter: true, widths: [6, 26, 18, 10, 13, 20, 21, 20, 40, 18, 30, 56, 17], rows: rowsOut },
    { name: '需人工', header: true, freeze: true, widths: [6, 26, 18, 13, 21, 20, 56, 30], rows: manual },
    { name: '统计', header: true, freeze: true, widths: [26, 8, 40], rows: stat },
  ])
  log('BACK rows=' + mapped.length + ' ' + stat.slice(1).map((x) => x[0] + '=' + x[1]).join(' '))
  log('OUT ' + outX)
  saveJson(outX.replace(/\.xlsx$/, '.json'), { generatedAt: new Date().toISOString(), rows: mapped, stat })
  return { out: outX }
}

/* ---------------- main ---------------- */
const cmd = argv[0] || ''
const input = argv[1]
const USAGE = [
  '用法：',
  '  node align-add.mjs report <对齐表.xlsx> [--out=x.xlsx] [--json=x.json] [--plans=plans-live.json] [--matlib=DIR] [--cache=FILE] [--days=7] [--no-fetch]',
  '  node align-add.mjs plan   <对齐表.xlsx> [--limit=N]',
  '  node align-add.mjs apply  <对齐表.xlsx> [--only=行号,...] [--limit=N] [--days=7] [--dry-run] [--state=FILE]',
  '  node align-add.mjs back   <判定.json> [--out=回传.xlsx] [--state=FILE]',
].join('\n')

try {
  if (cmd === 'report') {
    if (!input) throw new Error('缺对齐表路径')
    await runReport(input)
  } else if (cmd === 'plan') {
    if (!input) throw new Error('缺对齐表路径')
    const rep = await runReport(input)
    const n = Number(flag('limit') || 0)
    const gs = n > 0 ? rep.groups.slice(0, n) : rep.groups
    log('PLAN 要跑 ' + gs.length + ' 组：')
    gs.forEach((g, i) => log('  ' + (i + 1) + '. plan=' + g.plan + ' acct=' + g.acct + ' aavid=' + (g.aavid || '-') + ' 条数=' + g.rows.length + ' | ' + g.name))
  } else if (cmd === 'apply') {
    if (!input) throw new Error('缺对齐表路径')
    await runApply(input)
  } else if (cmd === 'back') {
    if (!input) throw new Error('缺判定 JSON 路径')
    runBack(input)
  } else {
    console.log(USAGE)
    process.exitCode = 2
  }
} catch (e) {
  console.log('ERR ' + ((e && e.stack) || e))
  process.exitCode = 3
}
