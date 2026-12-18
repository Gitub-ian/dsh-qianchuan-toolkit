#!/usr/bin/env node
/**
 * align-add.mjs v1.1.29 — 定点补素材（对齐表 -> 定位计划 -> 只补那几条 -> 回写处理情况）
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
// 1.1.55（用户 2026-12-17 选 3-B：产物带时间戳、永不覆盖）
// 1.1.57 F10：xlsx 被 Excel 占用（EBUSY）时改存 -r2 再试一次，别让整轮回传白跑
function writeXlsxSafe(file, sheets) {
  try { writeXlsx(file, sheets); return file }
  catch (e) {
    const msg = String((e && e.message) || e)
    if (!/EBUSY|EPERM|EACCES|being used|另一个程序/i.test(msg)) throw e
    const alt = file.replace(/\.xlsx$/, '') + '-r2.xlsx'
    writeXlsx(alt, sheets)
    log('XLSX-BUSY 目标被占用，改存 ' + alt)
    return alt
  }
}

const stamp = () => { const d = new Date(); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` }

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
    f = ''
    for (const x of ls.slice().reverse()) {
      try { const jj = JSON.parse(fs.readFileSync(path.join(dir, x), 'utf8')); if ((jj.rows || []).length) { f = path.join(dir, x); break } } catch (e) {}
    }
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
  if (!ls.length) return { file: '', rule: null, days: selrule.RECENT_DAYS }
  const f = path.join(dir, ls[ls.length - 1])
  const j = JSON.parse(fs.readFileSync(f, 'utf8'))
  return { file: f, rule: selrule.loadRule(j), days: selrule.RECENT_DAYS }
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
  const liveProd = prodHits.filter((h) => live.live.has(h.plan))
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
  // 用户口径（2026-12-16 m20664）：先按 商品×抖音号 命中；没命中时按 商品×负责人 找加号目标
  // 只有 1 条 → 直接加号；多条 → 取计划名含「新达人」的那 1 条加号；没有或多条含「新达人」→ 留人工并列候选
  if (prodHits.length) { out.st = '需人工-商品不匹配'; out.note = '该视频只在其他商品/暂停计划里'; return out }
  const ownCands = []
  if (owner) {
    const so = stripSym(owner)
    for (const p of mat.byPlan.values()) {
      if (!live.live.has(p.id)) continue
      if (p.meta.product !== prod) continue
      const po = stripSym(p.meta.owner)
      if (!po || po.indexOf(so) < 0) continue
      ownCands.push(p)
    }
    ownCands.sort((a, b) => (b.meta.mmdd || '').localeCompare(a.meta.mmdd || '') || (b.meta.group - a.meta.group) || String(b.id).localeCompare(String(a.id)))
  }
  if (ownCands.length === 1) {
    const p = ownCands[0]
    out.target = { id: p.id, name: p.name, acct: nick, uid: '', aavid: p.aavid || live.aavid || '', product: p.meta.product, owner: p.meta.owner, mmdd: p.meta.mmdd, group: p.meta.group, ct: 0, title: '', sel: 0 }
    out.st = '待补'
    out.note = '商品×负责人（' + owner + '）在投计划仅 1 条 → 自动加号后补素材'
    out.evidence = '同商品同负责人唯一命中计划 ' + p.id
    return out
  }
  const xdr = ownCands.filter((p) => String(p.name || '').indexOf('新达人') >= 0)
  if (ownCands.length > 1 && xdr.length === 1) {
    const p = xdr[0]
    out.target = { id: p.id, name: p.name, acct: nick, uid: '', aavid: p.aavid || live.aavid || '', product: p.meta.product, owner: p.meta.owner, mmdd: p.meta.mmdd, group: p.meta.group, ct: 0, title: '', sel: 0 }
    out.st = '待补'
    out.note = '商品×负责人（' + owner + '）在投 ' + ownCands.length + ' 条，取计划名含「新达人」的 1 条 → 自动加号后补素材'
    out.evidence = '同商品同负责人含「新达人」唯一命中计划 ' + p.id
    return out
  }
  out.st = '需手动：计划里加抖音号'
  if (ownCands.length > 1) {
    out.note = '商品×负责人（' + owner + '）在投 ' + ownCands.length + ' 条，需人工选加号目标：' + ownCands.map((p) => p.id + ' ' + p.name).join('；') + (xdr.length ? '（其中含「新达人」' + xdr.length + ' 条，无法唯一确定）' : '')
  } else {
    out.note = '商品 ' + prod + (owner ? '×' + owner : '') + ' 下没有在投计划，需人工'
  }
  return out
}

/* ---------------- report ---------------- */
async function runReport(input) {
  const t0 = Date.now()
  const owners = readOwnerCol(input)
  const { rows } = readAlignSheet(input)
  // 1.1.57 E2：给了 --only 的行号就只对这几行解析短链/判定，别的行保留原表内容（省 10-40 秒）
  const onlySet = flag('only') ? new Set(flag('only').split(',').map((x) => Number(x.trim()))) : null
  const matlibDir = flag('matlib') || path.join(W, 'align', 'matlib')
  const cacheF = flag('cache') || path.join(W, 'qc', 'links-cache.json')
  const outXlsx = flag('out') || path.join(W, 'align', '定点补素材-判定-' + stamp() + '.xlsx')
  const outJson = flag('json') || path.join(W, 'align', '定点补素材-判定-' + stamp() + '.json')
  const live = loadLive(flag('live') || flag('plans'))
  if (!live.live || live.live.size === 0) { log('ERR 在投集合为空（枚举失败或未建立基准），拒绝用素材库历史计划匹配；请先重跑枚举'); process.exit(4) }
  const mat = loadMatlib(matlibDir)
  // 1.1.34（用户 2026-12-15 定）：在投集合 = 最近一次全量扫描的那一批计划。
  // 旧规则「syncedAt 在 24h 内」会把昨天扫过、今天已删的计划也判成在投，于是反复去搜已删计划 ID（12-15 实测 11 组里 8 组是这种）。
  // 做法：按 syncedAt 升序，相邻间隔 > SWEEP_GAP_MIN 分钟切成不同批次；再丢掉「补素材单条重试」产生的小批次
  // （单条 apply/retry 也会写 matlib，只有 1-6 条，不能代表在投集合），最后取 to 最新的一批（1.1.42）。
  const SWEEP_GAP_MIN = Number(flag('sweep-gap-min') || 120)
  const synced = [...mat.byPlan.values()]
    .map((p) => ({ id: p.id, t: Date.parse(p.syncedAt || '') }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t)
  const batches = []
  for (const x of synced) {
    const cur = batches[batches.length - 1]
    if (cur && x.t - cur.to <= SWEEP_GAP_MIN * 60000) { cur.ids.push(x.id); cur.to = x.t }
    else batches.push({ ids: [x.id], from: x.t, to: x.t })
  }
  const SWEEP_MIN_RATIO = Number(flag('sweep-min-ratio') || 0.6)
  const maxN = batches.reduce((m, b) => Math.max(m, b.ids.length), 0)
  const fullScans = batches.filter((b) => b.ids.length >= Math.max(1, Math.ceil(maxN * SWEEP_MIN_RATIO)))
  let best = null
  for (const b of fullScans) {
    if (!best || b.to > best.to || (b.to === best.to && b.ids.length > best.ids.length)) best = b
  }
  // 1.1.43：把 syncedAt 晚于该批次末端的计划并进来——单条重试补素材会重刷个别计划的 syncedAt，只取最大批次会把真实在投计划漏掉
  const later = best ? synced.filter((x) => x.t > best.to).map((x) => x.id) : []
  const sweep = new Set(best ? best.ids.concat(later) : [])
  live.src = 'plans-live'
  // 1.1.44：有实时枚举文件时以它为准，syncedAt 批次只作兜底（补素材会刷新 syncedAt，会把真实在投计划挤出批次）
  if (!live.file && sweep.size) {
    live.live = sweep
    live.src = 'matlib-sweep(' + best.ids.length + ' plans +later=' + later.length + ' ' + new Date(best.from).toISOString() + '..' + new Date(best.to).toISOString() + ', gap<=' + SWEEP_GAP_MIN + 'm)'
  }
  const prodMap = loadProdMap()
  const { file: wlFile, rule, days: dfltDays } = loadRule()
  const days = Number(flag('days') || dfltDays)
  const nowS = Math.floor(Date.now() / 1000)

  const pickByAcct = (prod, nick, owner) => {
    const cands = []
    for (const p of mat.byPlan.values()) {
      if (!live.live.has(p.id)) continue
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
  const urls = rows.map((r) => { if (onlySet && !onlySet.has(r.row)) return ''; const m = String(r.link || '').match(SHORT_RE); return m ? m[0] : '' })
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
    const selected = !onlySet || onlySet.has(r.row)
    if (!selected && !(url && cache.get(url) && cache.get(url).vid)) {
      return { row: r.row, date: r.date, nick: r.nick, owner: owners[r.row] || '', product: stdProduct(r.product), productRaw: r.product, productId: (prodMap[stdProduct(r.product)] || {}).productId || '', vid: '', url, st: '待核', cls: 'only-skip', note: '本轮 --only 未选，未解析短链（回传保留原表内容）', evidence: '', target: null }
    }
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
  log('CONTEXT plans=' + meta.mat.plans + ' live=' + meta.live.live.size + ' src=' + (meta.live.src || '-') + ' rule=' + (meta.rule && meta.rule.size ? 'ok:' + meta.rule.size : 'EMPTY') + ' days=' + meta.days + ' aavid=' + (meta.live.aavid || '-'))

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
    groups.get(k).rows.push({ row: r.row, vid: r.vid, nick: r.nick, st: r.st, note: r.note || '' })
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

  meta.outXlsx = writeXlsxSafe(meta.outXlsx, [
    { name: '对齐明细', header: true, freeze: true, filter: true, widths: [6, 11, 18, 10, 13, 20, 21, 18, 8, 20, 42, 18, 20, 30, 52], rows: rowsOut, cellStyles: styles },
    { name: '待补清单', header: true, freeze: true, widths: [6, 20, 42, 18, 8, 21, 18, 13, 12], rows: rowsNeed },
    { name: '需人工', header: true, freeze: true, widths: [6, 18, 10, 13, 21, 26, 46, 30], rows: manual },
    { name: '统计', header: true, freeze: true, widths: [10, 20, 10, 8, 10, 10, 8], rows: stat },
  ])
  log('LIVE-SNAPSHOT ' + (meta.live.file || '(none)') + ' src=' + meta.live.src)
  log('OUT ' + meta.outXlsx)
  // 1.1.29（用户 2026-12-11 定）：回传表要保留原表所有列与原行顺序，只在末尾追加列——把原始表格整块存进判定 JSON
  const sheetsRaw = readXlsx(meta.input)
  const sh0 = sheetsRaw.find((s) => s.rows.length > 1) || sheetsRaw[0] || { rows: [] }
  const rawHead = (sh0.rows[0] || []).map((h) => String(h == null ? '' : h))
  const rawRows = sh0.rows.slice(1).filter((r) => Array.isArray(r) && r.some((x) => String(x == null ? '' : x).trim() !== ''))
  saveJson(meta.outJson, {
    generatedAt: new Date().toISOString(), input: meta.input, liveFile: meta.live.file, wlFile: meta.wlFile,
    days: meta.days, plans: meta.mat.plans, groups: [...groups.values()], rows: out, liveSrc: meta.live.src,
    src: path.resolve(meta.input), rawHead, rawRows,
  })
  log('JSON ' + meta.outJson)
  log('GROUPS ' + groups.size + ' 条计划×抖音号，' + [...groups.values()].reduce((a, g) => a + g.rows.length, 0) + ' 条素材')
  return { outXlsx: meta.outXlsx, outJson: meta.outJson, rows: out, groups: [...groups.values()] }
}

/* ---------------- apply ---------------- */
function judgeResult(g, out, rc, sec) {
  const p = parseNewmat(out)
  let st = '未勾上（卡片在但点不动）'
  let note = 'newmat rc=' + rc + ' sec=' + sec
  // 1.1.67（用户 2026-12-18）：执行级失败不能再写成「素材未就绪」（那是假结论）
  // 1.1.67 补：抽屉超时/号没匹配，但后面仍读到了 ACCT-READ（cards>=0）→ 说明其实读到了，按真实结果判
  const notRun = p.planErr || ((p.drawerFail || p.acctFound0) && p.cards < 0)
  if (p.planErr) { st = '执行失败（搜索不到计划）'; note = 'PLAN-ERR：列表搜不到计划 ' + g.plan + '（' + (p.errLine || 'SEARCH-MISS') + '），本次未执行' }
  else if (p.cards < 0 && p.drawerFail) { st = '待核（抖音号没读到）'; note = 'WAIT-DRAWER timeout：详情抽屉没打开，未读到任何卡片' }
  else if (p.cards < 0 && p.acctFound0) { st = '待核（抖音号没读到）'; note = 'ACCT-FILTER found=0：该抖音号没出现在计划 ' + g.plan + ' 的号列表里' }
  else if (p.miss) { st = '需手动：计划里加抖音号'; note = 'ACCT-MISS：该抖音号不在计划 ' + g.plan + ' 的抖音号列表' }
  else if (p.timeout) { st = '超时'; note = '单条计划超时（' + sec + 's），可关标签重开后重跑' }
  else if (p.cards === 0) { st = '素材未就绪，需手动'; note = '该抖音号 cards=0，平台还没这张素材' }
  else if (p.clicked > 0) { st = '已勾选（待复核）'; note = 'ACCT-SEL clicked=' + p.clicked + ' failed=' + p.failed }
  const planF = path.join(W, 'align', 'matlib', 'plan-' + g.plan + '.json')
  if (!notRun && fs.existsSync(planF)) {
    const j = loadJson(planF, null)
    if (j) {
      const verified = []
      for (const row of g.rows) {
        let sel = null
        for (const a of j.awemes || []) {
          for (const c of a.cards || []) if (String(c.vid) === String(row.vid)) sel = c.sel === 1 ? 1 : 0
        }
        verified.push({ vid: row.vid, sel })
      }
      if (verified.every((v) => v.sel === 1)) { st = '已添加'; note = '素材库复核 sel=1' }
      else if (verified.some((v) => v.sel === 0)) { st = '待补'; note = '卡片在但未勾上（复核 sel=0）' }
      else if (verified.every((v) => v.sel === null)) { st = '素材未就绪，需手动'; note = '该抖音号卡片列表里没有这条视频（cand=0，不是点不动）' }
    }
  }
  return { st, note, p }
}
function stashRows(g, st, note, logFile, state, stateF) {
  for (const row of g.rows) {
    state.rows[String(row.vid) + '@' + g.plan] = {
      vid: row.vid, plan: g.plan, planName: g.name, acct: g.acct, row: row.row,
      status: st, note, at: new Date().toISOString(), log: path.basename(logFile),
    }
  }
  saveJson(stateF, { updatedAt: new Date().toISOString(), rows: state.rows })
}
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
  return { out, rc: r.status, sec, err: r.error ? String(r.error.message) : '' }
}

function parseNewmat(out) {
  const s = String(out || '')
  const miss = /ACCT-MISS/.test(s)
  const read = s.match(/ACCT-READ\s+(.+?)\s+cards=(\d+)/)
  const sel = s.match(/ACCT-SEL\s+(.+?)\s+clicked=(\d+)\s+counter=(\d+)\s+failed=(\d+)/)
  const timeout = /WAIT-DRAWER timeout|单条计划超时|ETIMEDOUT/i.test(s)
  // 1.1.67：区分「没执行」与「执行了但没素材」
  const planErr = /PLAN-ERR/.test(s)
  const em = s.match(/PLAN-ERR\s+(\d+)\s+([^\r\n]{0,80})/)
  const errLine = em ? String(em[2]).trim() : ''
  const drawerFail = /WAIT-DRAWER timeout/.test(s)
  const acctFound0 = /ACCT-FILTER[^\r\n]*found=0\//.test(s)
  return {
    miss, planErr, errLine, drawerFail, acctFound0,
    cards: read ? Number(read[2]) : -1,
    clicked: sel ? Number(sel[2]) : -1,
    failed: sel ? Number(sel[4]) : -1,
    timeout,
    submitted: /SUBMIT \d+/.test(s),
    popupClosed: /POPUP-CLOSED 1/.test(s),
  }
}

// 1.1.69：一次 newmat 跑多个号时，日志按「ACCT-FILTER want=<号>」分段；record 只解析自己那段
function sliceAcctLog(s, acct) {
  const want = String(acct || '').trim()
  const wantN = normAcct(want)
  const lines = String(s || '').split(/\r?\n/)
  let cur = null
  const out = []
  for (const ln of lines) {
    const m = ln.match(/ACCT-FILTER(?:-PARTIAL)?\s+want=(.+?)\s+found=/)
    if (m) {
      const nm = String(m[1]).trim()
      cur = (nm === want || normAcct(nm) === wantN) ? 'self' : 'other'
      if (cur === 'self') out.push(ln)
      continue
    }
    if (cur === 'other') continue
    out.push(ln)
  }
  return out.join('\n')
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
    if (r.rc === null) {
      log('  SPAWN-FAIL ' + (r.err || '子进程起不来'))
      throw new Error('无法创建 newmat 子进程（' + (r.err || '') + '）；沙箱禁止 spawn 时请改用 bash scripts/align-add-apply.sh <对齐表>')
    }
    const jr = judgeResult(g, r.out, r.rc, r.sec)
    stashRows(g, jr.st, jr.note, logFile, state, stateF)
    log('  => ' + jr.st + ' (' + jr.note + ')')
  }
  const stat = {}
  for (const k of Object.keys(state.rows)) stat[state.rows[k].status] = (stat[state.rows[k].status] || 0) + 1
  log('APPLY-STATE ' + JSON.stringify(stat))
  log('STATE ' + stateF)
  return { groups: groups.length, state: stateF, stat }
}

// 1.1.68（用户 2026-12-18 批准 B 方案）：判定已唯一确定加号目标的行，执行器要先把号加进计划再补素材
// 只认两种 note：①'→ 自动加号后补素材'（商品×负责人唯一 / 新达人唯一）②'需先编辑计划加号'（商品×抖音号 命中计划但号不在）
function grpNeedAdd(g) {
  return (g.rows || []).some((r) => /自动加号/.test(String(r.note || '')) || /需先编辑计划加号/.test(String(r.note || '')))
}
async function runQueue(input) {
  const rep = await runReport(input)
  let groups = rep.groups
  const onlyRows = flag('only') ? new Set(flag('only').split(',').map((x) => Number(x.trim()))) : null
  if (onlyRows) groups = groups.filter((g) => g.rows.some((r) => onlyRows.has(r.row)))
  const limit = Number(flag('limit') || 0)
  const gl = groups.filter((g) => g.aavid)
  // 1.1.69（用户 2026-12-18）：执行单位＝计划。同一计划的号、素材一次做完，绝不重复进出同一条计划
  const byPlan = new Map()
  for (const g of gl) {
    const k = String(g.plan)
    if (!byPlan.has(k)) byPlan.set(k, { plan: k, aavid: g.aavid, name: g.name || '', accts: [], addAccts: [], rows: [] })
    const p = byPlan.get(k)
    if (!p.accts.includes(g.acct)) p.accts.push(g.acct)
    if (grpNeedAdd(g) && !p.addAccts.includes(g.acct)) p.addAccts.push(g.acct)
    for (const r of g.rows) if (!p.rows.includes(r.row)) p.rows.push(r.row)
  }
  let pl = [...byPlan.values()]
  if (limit > 0) pl = pl.slice(0, limit)
  const keep = new Set(pl.map((p) => p.plan))
  const gl2 = gl.filter((g) => keep.has(String(g.plan)))
  const outF = flag('out') || path.join(W, 'align', 'apply-queue.tsv')
  const planF = flag('plan-out') || path.join(W, 'align', 'apply-queue-plan.tsv')
  const lines = gl2.map((g) => [g.plan, g.acct, g.aavid, g.rows.map((r) => r.row).join(','), g.name, grpNeedAdd(g) ? '1' : '0'].join('\t'))
  const planLines = pl.map((p) => [p.plan, p.aavid, p.name, p.accts.join(','), p.addAccts.join(','), p.rows.join(',')].join('\t'))
  fs.mkdirSync(path.dirname(outF), { recursive: true })
  fs.writeFileSync(outF, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8')
  fs.writeFileSync(planF, planLines.join('\n') + (planLines.length ? '\n' : ''), 'utf8')
  log('QUEUE groups=' + lines.length + ' -> ' + outF)
  log('QUEUE-PLAN plans=' + planLines.length + ' -> ' + planF)
  log('QUEUE-JSON ' + rep.outJson)
  if (argv.includes('--cmds')) {
    const days = flag('days') || '30'
    const nAdd = pl.filter((p) => p.addAccts.length).length
    log('CMDS 共 ' + pl.length + ' 条计划（其中需先加号 ' + nAdd + ' 条）；一个计划一次做完，按顺序执行，每条前先 gate：')
    pl.forEach((p, i) => {
      log('  # [' + (i + 1) + '/' + pl.length + '] plan=' + p.plan + ' 号=' + p.accts.join(',') + (p.addAccts.length ? ' 需先加号=' + p.addAccts.join(',') : ''))
      log('  node scripts/align-add.mjs gate --step=apply --queue="' + outF + '"')
      if (p.addAccts.length) {
        log('  node scripts/edit-plan.mjs run ' + p.aavid + ' ' + p.plan + ' --names="' + p.addAccts.join(',') + '"')
        log('  # 加完立刻补素材，不等同步（1.1.69 用户拍板：有就是有，没有就是没有，没成功的最后统一重试）')
      }
      log('  node scripts/newmat.mjs apply ' + p.aavid + ' --days=' + days + ' --plan=' + p.plan + ' --acct="' + p.accts.join(',') + '" --force')
      for (const a of p.accts) log('  node scripts/align-add.mjs record --plan=' + p.plan + ' --acct="' + a + '" --log=<上一条 newmat START log=> --json="' + rep.outJson + '"')
    })
    log('CMDS-END 共 ' + pl.length + ' 条计划；优先用 align-add-apply.ps1 一次跑完（含末轮统一重试）')
  }
  return { file: outF, planFile: planF, n: lines.length, plans: planLines.length, json: rep.outJson }
}

async function runRecord() {
  const plan = flag('plan'); const acct = flag('acct'); const logF = flag('log'); const repJson = flag('json')
  if (!plan || !logF || !repJson) throw new Error('record 需要 --plan= --acct= --log= --json=')
  const rep = loadJson(repJson, null)
  if (!rep) throw new Error('读不到判定 JSON: ' + repJson)
  const rows = rep.rows.filter((r) => r.target && String(r.target.id) === String(plan) && String(r.target.acct || '') === String(acct))
  if (!rows.length) throw new Error('判定 JSON 里找不到 ' + plan + ' / ' + acct + ' 的行')
  const g = { plan: String(plan), acct: String(acct), name: (rows[0].target && rows[0].target.name) || '', rows }
  const stateF = flag('state') || path.join(W, 'align', 'align-add-state.json')
  const state = loadJson(stateF, { rows: {} })
  // 1.1.69：一次 newmat 跑多个号时日志有多段，只解析自己那段（原来取整份第一个 ACCT-READ/SEL，会串号）
  const logTxt = sliceAcctLog(fs.readFileSync(logF, 'utf8'), acct)
  let jr = judgeResult(g, logTxt, 0, 0)
  // 1.1.69：刚提交完素材库快照可能还没落盘（clicked>0 却复核不到）→ 重读，最多 3 次 x 2 秒
  for (let k = 1; k <= 3; k++) {
    if (!(jr.p.clicked > 0) || jr.st === '已添加') break
    if (!(jr.st === '待补' || jr.st === '素材未就绪，需手动' || jr.st === '已勾选（待复核）')) break
    await new Promise((r) => setTimeout(r, 2000))
    const again = judgeResult(g, logTxt, 0, 0)
    log('RECORD-REREAD ' + k + ' ' + jr.st + ' -> ' + again.st)
    jr = again
  }
  stashRows(g, jr.st, jr.note, logF, state, stateF)
  log('RECORD ' + g.plan + ' ' + g.acct + ' => ' + jr.st + ' (' + jr.note + ')')
  // 1.1.68：给执行器一个 ASCII 判据（Windows .ps1 不能用中文匹配）
  const code = jr.st === '已添加' ? 'done' : (jr.st === '素材未就绪，需手动' ? 'nomat' : 'fail')
  log('RECORD-CODE ' + code)
  return { st: jr.st, note: jr.note, code }
}

/* ---------------- back（回传表） ---------------- */
function runBack(repJson) {
  const rep = loadJson(repJson, null)
  if (!rep) throw new Error('读不到判定 JSON: ' + repJson)
  const state = loadJson(flag('state') || path.join(W, 'align', 'align-add-state.json'), { rows: {} })
  const FOUR = ['已添加', '素材未就绪，需手动', '需手动：计划里加抖音号', '未勾上（卡片在但点不动）']
  // 1.1.30：状态时间按东八区显示（此前直接截 ISO 字符串，显示的是 UTC）
  const isoToLocal = (v) => {
    if (!v) return ''
    const t = Date.parse(String(v))
    if (!Number.isFinite(t)) return String(v).slice(0, 16).replace('T', ' ')
    return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ')
  }
  // 1.1.57 E6：回传前对「已添加」行读素材库复核 sel；库里有卡但 sel=0/无记录 → 降级「待核」，堵住假成功
  const matlibDir0 = flag('matlib') || path.join(W, 'align', 'matlib')
  const matCache = new Map()
  const matOf = (pid) => {
    const k = String(pid)
    if (!matCache.has(k)) { const f = path.join(matlibDir0, 'plan-' + k + '.json'); matCache.set(k, fs.existsSync(f) ? loadJson(f, null) : null) }
    return matCache.get(k)
  }
  const selOf = (pid, vid) => {
    const p = matOf(pid)
    if (!p || !Array.isArray(p.awemes)) return null
    for (const aw of p.awemes) for (const c of (aw.cards || [])) if (String(c.vid || '') === String(vid)) return c.sel ? 1 : 0
    return null
  }
  let selMiss = 0
  const mapped = rep.rows.map((r) => {
    const key = String(r.vid) + '@' + (r.target ? r.target.id : '')
    const s = state.rows[key]
    let final = r.st
    let note = r.note
    if (s) { final = s.status; note = (s.note || '') + '（' + isoToLocal(s.at) + '）' }
    if (final === '已添加') {
      const sel = r.target ? selOf(r.target.id, r.vid) : null
      if (sel !== 1) { selMiss++; final = '待核'; note = (note || '') + '；回传校验：素材库 sel=' + (sel === null ? '无记录' : sel) }
    }
    let bucket = '其他'
    if (final === '已添加') bucket = '已添加'
    else if (final === '待核' || final === '已勾选（待复核）') bucket = '未执行/待复核'
    else if (final === '待补') bucket = s ? '未勾上（卡片在但点不动）' : '未执行/待复核'
    else if (final === '黑名单跳过' || final === '规则外跳过') bucket = final
    else if (final === '素材未就绪，需手动' || final === '超时') bucket = final === '超时' ? '超时' : '素材未就绪，需手动'
    else if (final === '需手动：计划里加抖音号') bucket = '需手动：计划里加抖音号'
    else if (final.indexOf('未勾上') === 0) bucket = '未勾上（卡片在但点不动）'
    else bucket = '需人工：' + final
    return { ...r, final, finalNote: note, bucket, stateAt: s ? s.at : '', log: s ? s.log : '', stateStatus: s ? s.status : '', stateNote: s ? (s.note || '') : '' }
  })
  // 1.1.29（用户 2026-12-11 定）：回传表 = 原表原样（列名/列序/行序全不改），只把状态与证据写进同名/近名列；
  // 原表没有这些列时，才在末尾按固定顺序补 APPEND 这几列。
  const APPEND = ['目标计划ID', '目标计划名', '抖音号', '视频ID', '说明/证据', '处理时间']
  const order = ['已添加', '素材未就绪，需手动', '需手动：计划里加抖音号', '未勾上（卡片在但点不动）', '未执行/待复核', '超时', '黑名单跳过', '规则外跳过']
  const rank = (b) => { const i = order.findIndex((x) => b === x || b.indexOf(x) === 0); return i < 0 ? 99 : i }
  const fmtCell = (v, h) => {
    const s = String(v == null ? '' : v).trim()
    const n = typeof v === 'number' ? v : (/^[0-9]+([.][0-9]+)?$/.test(s) ? Number(s) : NaN)
    if (Number.isFinite(n) && n > 20000 && n < 80000 && /日期|时间/.test(String(h || ''))) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000)
      return d.toISOString().slice(0, 10)
    }
    return v == null ? '' : v
  }
  const fmtCtTxt = (ct) => {
    if (!ct) return ''
    const d = new Date(ct * 1000 + 8 * 3600 * 1000)
    return d.toISOString().slice(0, 16).replace('T', ' ')
  }
  const noteOf = (r) => (r ? (r.evidence ? r.evidence + '；' : '') + r.finalNote : '')
  const FIELDS = [
    ['处理情况', (r) => (r ? r.bucket : '')],
    ['原判定', (r) => (r ? r.st : '')],
    ['实测状态', (r) => (r ? (r.stateStatus === '已添加' ? '已勾选（sel=1）' : (r.stateNote || r.stateStatus || '')) : '')],
    ['本轮动作', (r) => (r && r.stateStatus ? 'apply' : '')],
    ['产品', (r) => (r ? r.product : '')],
    ['商品ID', (r) => (r ? r.productId : '')],
    ['视频ID', (r) => (r ? r.vid : '')],
    ['短链', (r) => (r ? r.url : '')],
    ['在投计划ID', (r) => (r && r.target ? r.target.id : '')],
    ['目标计划ID', (r) => (r && r.target ? r.target.id : '')],
    ['计划名', (r) => (r && r.target ? r.target.name : '')],
    ['目标计划名', (r) => (r && r.target ? r.target.name : '')],
    ['抖音号', (r) => (r && r.target ? r.target.acct : '')],
    ['达人昵称', (r) => (r ? r.nick : '')],
    ['卡片创建时间', (r) => (r && r.target && r.target.ct ? fmtCtTxt(r.target.ct) : '')],
    ['说明', noteOf],
    ['说明/证据', noteOf],
    ['处理时间', (r) => (r ? isoToLocal(r.stateAt) : '')],
  ]
  const normH = (s) => String(s == null ? '' : s).replace(/[\s/／-]/g, '')
  const BY_NAME = Object.fromEntries(FIELDS)
  // 同义列：表里已有这些列时，不再追加对应列
  const KEY = { '在投计划ID': 'planId', '目标计划ID': 'planId', '计划名': 'planName', '目标计划名': 'planName', '达人昵称': 'acct', '抖音号': 'acct' }
  const keyOf = (n) => (n ? (KEY[n] || n) : '')
  const matchName = (h) => {
    const hn = normH(h)
    if (!hn) return null
    let best = null
    for (const [kw] of FIELDS) {
      const kn = normH(kw)
      if (hn === kn) return kw
      if (hn.indexOf(kn) >= 0 && (!best || kn.length > best.k)) best = { k: kn.length, kw }
    }
    return best ? best.kw : null
  }
  const freeFields = []
  let hdr
  let rowsOut
  let widths
  if (Array.isArray(rep.rawHead) && rep.rawHead.length) {
    const head0 = rep.rawHead.map((h) => String(h == null ? '' : h))
    const getters = head0.map((h) => BY_NAME[matchName(h)] || null)
    const matchedKeys = new Set(head0.map((h) => keyOf(matchName(h))).filter(Boolean))
    for (const kw of APPEND) if (!matchedKeys.has(keyOf(kw))) freeFields.push([kw, BY_NAME[kw]])
    hdr = head0.concat(freeFields.map((f) => f[0]))
    widths = head0.map((h) => (/链接/.test(h) ? 40 : (/说明/.test(h) ? 56 : (/计划名/.test(h) ? 40 : 16)))).concat(freeFields.map(() => 20))
    const byRow = new Map(mapped.map((r) => [r.row, r]))
    const rowOf = (base, r) => {
      const line = base.map((v, i) => fmtCell(v, head0[i]))
      while (line.length < head0.length) line.push('')
      const filled = line.map((v, i) => (getters[i] ? getters[i](r || null) : v))
      return filled.concat(freeFields.map((f) => f[1](r || null)))
    }
    rowsOut = [hdr]
    rep.rawRows.forEach((base, i) => rowsOut.push(rowOf(base, byRow.get(i + 2))))
    for (const r of mapped) if (!rep.rawRows[r.row - 2]) rowsOut.push(rowOf(head0.map(() => ''), r))
  } else {
    hdr = ['行号'].concat(APPEND)
    widths = [6, 26, 20, 40, 18, 21, 56, 17]
    rowsOut = [hdr]
    for (const r of mapped.slice().sort((a, b) => a.row - b.row)) {
      rowsOut.push([r.row, r.bucket, r.target ? r.target.id : '', r.target ? r.target.name : '', r.target ? r.target.acct : '', r.vid, noteOf(r), r.stateAt ? String(r.stateAt).slice(0, 16).replace('T', ' ') : ''])
    }
  }
  mapped.sort((a, b) => rank(a.bucket) - rank(b.bucket) || a.row - b.row)
  const manual = [['行号', '处理情况', '达人昵称', '产品', '视频ID', '目标计划ID', '说明', '短链']]
  for (const r of mapped) if (r.bucket !== '已添加') manual.push([r.row, r.bucket, r.nick, r.product, r.vid, r.target ? r.target.id : '', r.finalNote, r.url])
  const cnt = (b) => mapped.filter((r) => r.bucket === b).length
  const stat = [['处理情况', '条数', '要不要你做']]
  // 1.1.56 F6（用户 2026-12-17 批准）：回传表写明本轮在投快照来源，便于核对「只读一次」
  stat.push(['在投来源', '', String(rep.liveSrc || '未记录')])
  stat.push(['在投快照', '', String(rep.liveFile || '-')])
  stat.push(['已添加', cnt('已添加'), '不用管'])
  stat.push(['素材未就绪，需手动', cnt('素材未就绪，需手动'), '隔时重跑或人工看'])
  stat.push(['需手动：计划里加抖音号', cnt('需手动：计划里加抖音号'), '先编辑计划加抖音号，再加素材'])
  stat.push(['未勾上（卡片在但点不动）', cnt('未勾上（卡片在但点不动）'), '手点或下次批量再试'])
  stat.push(['未执行/待复核', cnt('未执行/待复核'), '还没跑 apply，或勾了但库未刷新'])
  if (cnt('超时')) stat.push(['超时', cnt('超时'), '关标签重开后重跑'])
  stat.push(['黑名单跳过', cnt('黑名单跳过'), '口径：永不勾'])
  const outX = flag('out') || repJson.replace(/\.json$/, '') + '-回传-' + stamp() + '.xlsx'
  const outReal = writeXlsxSafe(outX, [
    { name: '回传', header: true, freeze: true, filter: true, widths, rows: rowsOut },
    { name: '需人工', header: true, freeze: true, widths: [6, 26, 18, 13, 21, 20, 56, 30], rows: manual },
    { name: '统计', header: true, freeze: true, widths: [26, 8, 40], rows: stat },
  ])
  log('BACK rows=' + mapped.length + ' ' + stat.slice(1).map((x) => x[0] + '=' + x[1]).join(' ') + (selMiss ? ' VERIFY-待核=' + selMiss : ' VERIFY-ok'))
  log('OUT ' + outReal)
  saveJson(outX.replace(/\.xlsx$/, '.json'), { generatedAt: new Date().toISOString(), rows: mapped, stat })
  return { out: outX }
}

/* ---------------- verify（断点自愈：判断该组素材是否真的落库） ---------------- */
function runVerify() {
  const plan = flag('plan'); const acct = flag('acct'); const repJson = flag('json')
  if (!plan || !acct || !repJson) throw new Error('verify 需要 --plan= --acct= --json=')
  const rep = loadJson(repJson, null)
  if (!rep) throw new Error('读不到判定 JSON: ' + repJson)
  const rows = (rep.rows || []).filter((r) => r.target && String(r.target.id) === String(plan) && String(r.target.acct || '') === String(acct))
  if (!rows.length) { log('VERIFY-NODATA ' + plan + ' ' + acct); process.exitCode = 1; return }
  const dir = flag('matlib') || path.join(W, 'align', 'matlib')
  const f = path.join(dir, 'plan-' + plan + '.json')
  if (!fs.existsSync(f)) { log('VERIFY-NOFILE ' + f); process.exitCode = 1; return }
  const p = loadJson(f, null)
  const cards = []
  for (const aw of (p.awemes || [])) for (const c of (aw.cards || [])) cards.push(c)
  const vids = rows.map((r) => String(r.vid))
  const missing = vids.filter((v) => !cards.some((c) => String(c.vid) === v && c.sel))
  log('VERIFY plan=' + plan + ' acct=' + acct + ' vids=' + vids.length + ' missing=' + missing.length)
  process.exitCode = missing.length ? 1 : 0
}

/* ---------------- gate（步骤闸门，1.1.65） ---------------- */
function runGate() {
  const step = String(flag("step") || "").trim()
  const repJson = String(flag("json") || "").trim()
  const qf = String(flag("queue") || path.join(W, "align", "apply-queue.tsv"))
  const stf = String(flag("state") || path.join(W, "align", "align-add-state.json"))
  const chk = (label, f) => (!f ? label + "=未传" : (fs.existsSync(f) && fs.statSync(f).size > 0 ? "" : label + "=" + f + "(缺失或空)"))
  const need = {
    report: [["判定JSON", repJson]],
    queue: [["判定JSON", repJson], ["执行清单", qf]],
    apply: [["执行清单", qf]],
    record: [["执行清单", qf], ["状态文件", stf]],
    back: [["判定JSON", repJson]],
  }
  if (!need[step]) { log("GATE-FAIL step=" + (step || "(空)") + " 只支持 report|queue|apply|record|back（R-GATE-STEP）"); process.exitCode = 5; return }
  const bad = need[step].map(([l, f]) => chk(l, f)).filter(Boolean)
  if (bad.length) { log("GATE-FAIL step=" + step + " " + bad.join(" ") + "（R-GATE-MISSING：先跑上一步）"); process.exitCode = 5; return }
  log("GATE-OK step=" + step + " " + need[step].map(([l, f]) => l + "=" + f).join(" "))
}

/* ---------------- main ---------------- */
const cmd = argv[0] || ''
const input = argv[1]
const USAGE = [
  '用法：',
  '  node align-add.mjs report <对齐表.xlsx> [--out=x.xlsx] [--json=x.json] [--live=plans-live.json] [--plans=plans-live.json] [--matlib=DIR] [--sweep-gap-min=120] [--sweep-min-ratio=0.6] [--cache=FILE] [--days=7] [--no-fetch]',
  '  node align-add.mjs plan   <对齐表.xlsx> [--limit=N]',
  '  node align-add.mjs apply  <对齐表.xlsx> [--only=行号,...] [--limit=N] [--days=7] [--dry-run] [--state=FILE]  (需要能 spawn 子进程)',
  '  node align-add.mjs queue  <对齐表.xlsx> --cmds [--only=行号,...] [--limit=N]  (推荐：只打印命令清单，逐条执行；1.1.65；1.1.68 需加号的行多一条 edit-plan)',
  '  node align-add.mjs queue  <对齐表.xlsx> [--only=...] [--limit=N] [--out=align/apply-queue.tsv] [--plan-out=align/apply-queue-plan.tsv] [--live=plans-live.json]',
  '  1.1.69：queue 同时出「计划级队列」（一行一条计划，含号列表/需加号列表），执行器按计划进出一次',
  '  说明：本轮只读一次在投；--live= 显式指定快照，不再自己挑最新一份（1.1.56）',
  '  node align-add.mjs record --plan=ID --acct=抖音号 --log=单次日志 --json=判定.json  (照命令清单逐条跑时调用；1.1.65)',
  '  node align-add.mjs back   <判定.json> [--out=回传.xlsx] [--state=FILE] [--matlib=DIR]  (1.1.57 起回传前复核素材库 sel) ',
'  node align-add.mjs verify --plan=ID --acct=抖音号 --json=判定.json [--matlib=DIR]  (断点自愈：sel 缺失 exit 1 → flow 删断点重跑)',
'  1.1.57：--only= 行号只解析这几行（E2）；back 对「已添加」行复核素材库 sel（E6）；xlsx 被占用改存 -r2（F10）',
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
  } else if (cmd === 'queue') {
    if (!input) throw new Error('缺对齐表路径')
    await runQueue(input)
  } else if (cmd === 'record') {
    await runRecord()
  } else if (cmd === 'verify') {
    runVerify()
  } else if (cmd === 'gate') {
    runGate()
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
