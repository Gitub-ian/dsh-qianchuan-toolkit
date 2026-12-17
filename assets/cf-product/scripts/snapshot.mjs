// snapshot.mjs —— 在投素材快照（只读：不勾选、不点确定、不改任何计划）
// 用法:
//   node snapshot.mjs <aavid> [--plan=<计划ID>] [--max=999] [--out=<目录>]
// 产物: <out>/snap-<时间>.jsonl（每条计划一行）、同名前缀 .log、plans-<时间>.json
process.env.QC_CDP_PORT = process.env.QC_CDP_PORT || '9223'
import fs from 'node:fs'
import path from 'node:path'
import { connect, listPages } from './cdpconn.mjs'
import { ensureProductList } from './listtab.mjs'

const argv = process.argv.slice(2)
const aavid = argv[0]
if (!aavid) { console.log('usage: node snapshot.mjs <aavid> [--plan=ID] [--max=N] [--out=DIR]'); process.exit(2) }
const argOf = (k, d) => { const x = argv.find((a) => a.startsWith('--' + k + '=')); return x ? x.split('=')[1] : d }
const ONE = argOf('plan', '')
const QUEUE = argOf('queue', '')
const SKIP = argOf('skip', '')
const MAX = Number(argOf('max', '999'))
const W = process.env.QC_WORKDIR || process.cwd()
const OUT = argOf('out', path.join(W, 'align', 'snapshots'))
fs.mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const T0 = Date.now()
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const LOGF = path.join(OUT, 'snap-' + STAMP + '.log')
const JSONL = path.join(OUT, 'snap-' + STAMP + '.jsonl')
const SNAPID = STAMP
function logLine(s) { const line = '[' + ((Date.now() - T0) / 1000).toFixed(1) + 's] ' + s; console.log(line); try { fs.appendFileSync(LOGF, line + String.fromCharCode(10)) } catch (e) {} }

const LIST_URL = 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + aavid + '&campaignType=1&uniTab=ad&marGoal=1&uniVideoTab=1&overallPromViewTab=plan'
const NAV = '.main-vmok-plugin-tabs__nav-list'

const all = await listPages()
const cands = all.filter((p) => p.type === 'page' && (p.url || '').indexOf('jinritemai') >= 0)
const tab = cands.find((p) => (p.url || '').indexOf(aavid) >= 0 && (p.url || '').indexOf('overall-prom') >= 0) || cands.find((p) => (p.url || '').indexOf('overall-prom') >= 0) || cands[0]
if (!tab) { logLine('ERR 没有千川标签页'); process.exit(2) }
const page = await connect('jinritemai', { id: tab.id })
logLine('TAB ' + String(tab.url).slice(0, 90))

async function waitJs(expr, ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await page.eval(expr, 20000)) return true } catch (e) {} await sleep(400) } return false }
async function clickExact(txt) { return await page.eval("(() => { const t = " + JSON.stringify(txt) + "; const ls = [...document.querySelectorAll('span,div,button,a,li')].filter(e => e.children.length === 0 && (e.innerText||'').trim() === t && e.getBoundingClientRect().width > 0); if (!ls.length) return 'none'; ls[ls.length-1].click(); return 'ok' })()") }
async function mouse(x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}
const key = async (k, vk) => { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }) }

async function openList() {
  for (let att = 0; att < 3; att++) {
    if (att === 0) { await page.send('Page.navigate', { url: LIST_URL }, 25000); await sleep(2500) }
    else { await page.send('Page.reload', { ignoreCache: true }, 25000); await sleep(4200) }
    try { await key('Escape', 27) } catch (e) {}
    await sleep(300)
    try { await key('Escape', 27) } catch (e) {}
    await sleep(300)
    await waitJs("document.body.innerText.indexOf('计划视图') >= 0 || document.body.innerText.indexOf('商品自选') >= 0", 25000)
    // 1.1.45：统一走 listtab 守卫（JS 点击 -> 真实鼠标 -> 重载，三轮校验，失败截图）
    try { await ensureProductList(page, { log: logLine, sleep, needStatus: false, shotPath: path.join(W, 'qc', 'listtab-snapshot.png') }) } catch (e) { logLine('LISTTAB ' + String(e.message).slice(0, 120)) }
    await sleep(1000)
    let n = (await pageRows()).length
    if (!n) {
      const b = await page.eval(CHIP_AT('商品自选'), 15000).catch(() => 'null')
      if (b && b !== 'null') { const p = JSON.parse(b); await mouse(p.x, p.y); await sleep(2600); n = (await pageRows()).length }
    }
    logLine('LIST-READY att=' + att + ' rows=' + n)
    if (n > 0) { await sleep(400); return }
  }
  throw new Error('列表读不到计划行（3 次重载失败）')
}
const CHIP_AT = (label) => "(() => { const T = (s) => (s||'').replace(/[\\s]+/g,' ').trim(); const ls = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && T(e.innerText) === " + JSON.stringify(label) + " && e.getBoundingClientRect().width > 0); if (!ls.length) return 'null'; const e = ls[ls.length-1]; const r = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) }) })()"

const STATUSBOX = "(() => { const T = (s) => (s || '').replace(/[\\s]+/g, ' ').trim(); const ls = [...document.querySelectorAll('*')].filter((x) => { if (x.closest('tbody')) return false; const t = T(x.innerText); return t === '请筛选计划状态' || t === '投放中' }); if (!ls.length) return null; const leaf = ls[ls.length - 1]; const txt = T(leaf.innerText); let n = leaf; for (let i = 0; i < 5 && n; i++) { const r = n.getBoundingClientRect(); if (r.width > 120 && r.height > 18) return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), text: txt }; n = n.parentElement } const r2 = leaf.getBoundingClientRect(); return { x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2), text: txt } })()"
async function filterRunning() {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const box = await page.eval(STATUSBOX, 20000)
    if (!box) throw new Error('找不到计划状态筛选框')
    logLine('FILTER-CHIP attempt=' + attempt + ' chip=' + box.text)
    if (box.text === '投放中') return
    await mouse(box.x, box.y)
    await sleep(1100)
    await key('ArrowDown', 40); await sleep(300)
    await key('Enter', 13)
    let box2 = null
    for (let i = 0; i < 10; i++) { await sleep(300); box2 = await page.eval(STATUSBOX, 20000); if (box2 && box2.text === '投放中') break }
    logLine('FILTER-AFTER attempt=' + attempt + ' chip=' + (box2 ? box2.text : 'nochip'))
    if (box2 && box2.text === '投放中') return
    await key('Escape', 27); await sleep(700)
  }
  throw new Error('状态筛选没切到投放中（2 次尝试失败）')
}
const ROWS = "(() => { const T = (s) => (s || '').replace(/[\\s\\u00a0]+/g, ' ').trim(); const out = []; for (const tr of document.querySelectorAll('tbody tr')) { const t = T(tr.innerText); if (t.indexOf('ID') < 0) continue; const m = t.match(/ID[:：]\\s*(\\d{10,})/); if (!m) continue; const raw = t.split(' ID')[0]; const name = raw.replace(/^[[【]\\s*(?:扶持中|已暂停|投放中|已删除|审核中|删除中|待审核)\\s*[\\]】]\\s*/, ''); out.push({ id: m[1], name: name.slice(0, 60), run: t.indexOf('投放中') >= 0, text: t.slice(0, 500) }) } return JSON.stringify(out) })()"
async function pageRows() { try { return JSON.parse(await page.eval(ROWS, 20000)) } catch (e) { return [] } }
async function enumerate() {
  const seen = new Map()
  for (let w = 0; w < 25; w++) { const rr = await pageRows(); if (rr.length) break; await sleep(800) }
  const first = await pageRows()
  logLine('ROWS first=' + first.length + (first.length ? ' sample=' + first[0].id : ''))
  for (let p = 0; p < 12; p++) {
    for (const r of await pageRows()) if (!seen.has(r.id)) seen.set(r.id, r)
    if (seen.size >= MAX) break
    const np = await page.eval("(() => { const b = document.querySelector('li.aurora-qc-pagination-next'); if (!b) return 'none'; if (/disabled/.test(String(b.className || ''))) return 'disabled'; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }) })()", 20000)
    if (np === 'none' || np === 'disabled') break
    const pp = JSON.parse(np)
    await sleep(300)
    const sig = JSON.stringify(await pageRows())
    await mouse(pp.x, pp.y)
    for (let k = 0; k < 24; k++) { await sleep(250); const rr = await pageRows(); if (rr.length && JSON.stringify(rr) !== sig) break }
  }
  const list = [...seen.values()].filter((r) => r.run)
  logLine('PLANS-RUNNING ' + list.length)
  return list
}

const INPUT_VAL = "(() => { const i = [...document.querySelectorAll('input')].find(x => /输入计划名称|回车搜索/.test(x.placeholder || '')); return i ? i.value : 'noinput' })()"
const INPUT_FOCUS = "(() => { const i = [...document.querySelectorAll('input')].find(x => /输入计划名称|回车搜索/.test(x.placeholder || '')); if (!i) return 'noinput'; i.focus(); return document.activeElement === i ? 'focused' : 'lost' })()"
const PRESS_ENTER = "(() => { const i = document.activeElement && document.activeElement.tagName === 'INPUT' ? document.activeElement : [...document.querySelectorAll('input')].find(x => /回车搜索|计划名称|计划ID|计划 ID/.test(x.placeholder||'')); if (!i) return 'noinput'; const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }; i.dispatchEvent(new KeyboardEvent('keydown', k)); i.dispatchEvent(new KeyboardEvent('keyup', k)); return 'sent' })()"
async function pressEnterJs() { return await page.eval(PRESS_ENTER, 15000).catch(() => 'err') }
async function clickSearchIcon() {
  const r = await page.eval("(() => { const e = [...document.querySelectorAll('*')].find(x => /search-icon|promotion-more-filter-search/i.test(String(x.className||'')) && x.getBoundingClientRect().width > 6); if (!e) return 'none'; const b = e.getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.x + b.width/2), y: Math.round(b.y + b.height/2) }) })()", 15000).catch(() => 'none')
  if (r === 'none') return false
  const p = JSON.parse(r)
  await mouse(p.x, p.y)
  return true
}
const TOTAL_TXT = "(() => { const e = document.querySelector('li.aurora-qc-pagination-total-text'); return e ? (e.innerText||'').replace(/[\\s]+/g,' ').trim() : '' })()"
async function typeSearch(planId) {
  for (let k = 0; k < 3; k++) {
    const rect = await page.eval("(() => { const i = [...document.querySelectorAll('input')].find(x => /输入计划名称|回车搜索/.test(x.placeholder || '')); if (!i) return 'noinput'; const r = i.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) }) })()", 15000)
    if (rect === 'noinput') return 'noinput'
    const p = JSON.parse(rect)
    await page.eval(INPUT_FOCUS, 15000)
    await mouse(p.x, p.y)
    await sleep(180)
    await page.eval("(() => { const i = [...document.querySelectorAll('input')].find(x => /输入计划名称|回车搜索/.test(x.placeholder || '')); if (!i) return 0; const d = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value'); d.set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); return 1 })()", 15000)
    await page.send('Input.insertText', { text: String(planId) })
    await sleep(320)
    const v = await page.eval(INPUT_VAL, 15000)
    if (String(v) === String(planId)) {
      await pressEnterJs()
      await sleep(900)
      const t1 = await page.eval(TOTAL_TXT, 15000).catch(() => '')
      const onPage = (await pageRows()).some((r) => r.id === String(planId))
      if (!onPage) { await clickSearchIcon(); await sleep(900) }
      logLine('SEARCH-TYPE ' + planId + ' total=' + t1 + ' onPage=' + onPage)
      return 'ok'
    }
    logLine('TYPE-RETRY k=' + k + ' val=' + v + ' want=' + planId)
  }
  return 'badtype'
}
const uniqRow = (id) => "(() => { const rs = [...document.querySelectorAll('tbody tr')].filter(r => (r.innerText||'').indexOf(" + JSON.stringify(id) + ") >= 0); return rs.length === 1 })()"
async function gotoPage1() {
  for (let i = 0; i < 12; i++) {
    const cur = await page.eval("(() => { const a = document.querySelector('li.aurora-qc-pagination-item-active'); return a ? (a.innerText||'').trim() : '' })()", 15000).catch(() => '')
    if (!cur || cur === '1') return
    const b = await page.eval("(() => { const b = document.querySelector('li.aurora-qc-pagination-prev'); if (!b) return 'none'; if (/disabled/.test(String(b.className||''))) return 'none'; const r = b.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) }) })()", 15000).catch(() => 'none')
    if (b === 'none') return
    const p = JSON.parse(b); await mouse(p.x, p.y); await sleep(1300)
  }
}
async function findRowByPaging(planId) {
  await page.eval("(() => { const i = [...document.querySelectorAll('input')].find(x => /输入计划名称|回车搜索/.test(x.placeholder||'')); if (!i) return 0; const d = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value'); d.set.call(i,''); i.dispatchEvent(new Event('input',{bubbles:true})); return 1 })()", 15000).catch(() => 0)
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await sleep(2500)
  await gotoPage1()
  for (let p = 0; p < 12; p++) {
    if ((await pageRows()).some((r) => r.id === planId)) return true
    const np = await page.eval("(() => { const b = document.querySelector('li.aurora-qc-pagination-next'); if (!b) return 'none'; if (/disabled/.test(String(b.className||''))) return 'disabled'; const r = b.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) }) })()", 20000).catch(() => 'none')
    if (np === 'none' || np === 'disabled') return false
    const pp = JSON.parse(np); await sleep(300); await mouse(pp.x, pp.y); await sleep(1600)
  }
  return false
}
async function searchPlanId(planId) {
  for (let att = 0; att < 3; att++) {
    if (att === 1) { await page.send('Page.reload', { ignoreCache: true }); await sleep(3500); await waitJs("document.body.innerText.indexOf('计划视图') >= 0", 20000); await clickExact('计划视图'); await sleep(1000); await clickExact('商品自选'); await sleep(1500) }
    if (att === 2) await openList()
    const r = await typeSearch(planId)
    if (r === 'ok' && (await waitJs(uniqRow(planId), 6000))) return
    logLine('SEARCH-MISS ' + planId + ' attempt=' + att + ' type=' + r)
  }
  if (await findRowByPaging(planId)) { logLine('SEARCH-FALLBACK-PAGES ' + planId); return }
  throw new Error('搜索该 ID 没有出唯一 1 行: ' + planId)
}

const CHIP_ROW = (planId) => "(() => { const P = " + JSON.stringify(planId) + "; const tr = [...document.querySelectorAll('tbody tr')].find(r => (r.innerText||'').indexOf(P) >= 0); if (!tr) return 'norow'; const leaves = [...tr.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.innerText||'').trim().length > 0); const first = (tr.innerText||'').split(String.fromCharCode(10)).map(s => s.trim()).filter(Boolean)[0]; const el = leaves.find(e => e.innerText.trim() === first) || leaves.find(e => e.innerText.trim() === '素材'); if (!el) return 'nochip'; el.click(); return 'ok' })()"
async function openDrawer(planId) {
  const chip = await page.eval(CHIP_ROW(planId), 20000)
  if (chip !== 'ok') throw new Error('打不开素材入口: ' + chip)
  if (!(await waitJs('document.body.innerText.indexOf("保障历史") >= 0', 15000))) throw new Error('详情抽屉未打开')
  await sleep(1200)
  const mt = await page.eval("(() => { const roots = [...document.querySelectorAll('*')].filter(e => { const t = e.innerText || ''; return t.indexOf('保障历史') >= 0 && t.indexOf('素材') >= 0 && t.length > 100 }); if (!roots.length) return 'noroot'; roots.sort((a,b) => a.innerText.length - b.innerText.length); const r = roots[0]; const lv = [...r.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.innerText||'').trim() === '素材'); if (!lv.length) return 'notab'; lv[0].click(); return 'ok' })()", 20000)
  if (mt !== 'ok') throw new Error('素材 tab: ' + mt)
  if (!(await waitJs('document.body.innerText.indexOf("素材来源") >= 0', 15000))) throw new Error('素材 tab 未就绪')
}

async function inPageParse() {
  const T = (s) => (s || '').replace(/[\s\u00a0]+/g, ' ').trim()
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const ct = (w) => { const els = [...document.querySelectorAll('div,span,li,a,button')].filter((x) => T(x.innerText) === w && x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().y < 260); if (!els.length) return 'miss'; els[els.length - 1].click(); return 'ok' }
  ct('素材'); await sleep(3200)
  const parse = () => {
    const byId = new Map()
    const nodes = [...document.querySelectorAll('div,tr,li')].filter((e) => { const t = e.innerText || ''; return /素材ID[：:]\s*[0-9]{8,}/.test(t) && /\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/.test(t) })
    for (const r of nodes) {
      const t = (r.innerText || '').replace(/[\s\u00a0]+/g, ' ')
      const m = t.match(/素材ID[：:]\s*([0-9]{8,})/)
      if (!m) continue
      const am = t.match(/([^\s]{1,30})\s+ID[：:]\s*([A-Za-z0-9_]{5,})\s*-\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/)
      const title = t.split(/素材ID[：:]/)[0].replace(/^.{0,12}?视频\s*/, '').trim()
      const rec = { mid: m[1], title: title.slice(0, 200), aweme: am ? am[1] : '', awemeId: am ? am[2] : '', date: am ? am[3] : '', row: t.slice(0, 300), len: t.length }
      const prev = byId.get(m[1])
      if (!prev || t.length < prev.len) byId.set(m[1], rec)
    }
    return [...byId.values()]
  }
  const acc = parse()
  for (const a of acc) delete a.len
  const body1 = T(document.body.innerText)
  const cnt1 = (body1.match(/共\s*\d+\s*个视频/) || [])[0] || ''
  return JSON.stringify({ pages: ['1'], count: acc.length, cnt: cnt1, list: acc })
}

async function closeDrawer() {
  await key('Escape', 27); await sleep(900)
  const still = await page.eval("document.body.innerText.indexOf('素材来源') >= 0", 15000).catch(() => false)
  if (still) {
    await page.eval("(() => { const e = [...document.querySelectorAll('*')].find(x => /drawer-close|drawer-close-icon/.test(String(x.className||'')) && x.getBoundingClientRect().width > 0); if (e) { e.click(); return 1 } return 0 })()", 15000).catch(() => 0)
    await sleep(900)
  }
}

function parseRowInfo(t) {
  const g = (re) => { const m = (t || '').match(re); return m ? m[1] : '' }
  return {
    budget: g(/每日预算\s*(\d+)\s*元/),
    roi: g(/综合营销ROI目标\s*([\d.]+)/),
    metric: g(/退款优化周期\s*(1小时|24小时)净成交/),
    awemes: Number(g(/(\d+)\s*抖音号/) || 0),
  }
}

async function matPageNums() {
  try {
    const j = await page.eval("JSON.stringify([...document.querySelectorAll('li.main-vmok-plugin-page-turner__item')].filter((e) => { const t = (e.innerText || '').trim(); return /^\\d+$/.test(t) && e.getBoundingClientRect().x > 900 }).map((e) => Number((e.innerText || '').trim())))", 20000)
    return JSON.parse(j || '[]')
  } catch (e) { return [] }
}
async function matClickNum(n) {
  try {
    return await page.eval("(() => { const T = (s) => (s || '').replace(/[\\s\\u00a0]+/g, '  ').trim(); const li = [...document.querySelectorAll('li.main-vmok-plugin-page-turner__item')].find((e) => T(e.innerText) === '" + n + "' && e.getBoundingClientRect().x > 900); if (!li) return 'miss'; li.click(); return 'ok' })()", 20000)
  } catch (e) { return 'err' }
}
async function matScanAll() {
  const one = async () => { const j = await page.eval('(' + inPageParse.toString() + ')()', 30000); return JSON.parse(j || '{}') }
  const acc = []; const pages = ['1']
  const cur = await one(); acc.push(...(cur.list || [])); let cnt = cur.cnt || ''
  let guard = 0; let stagnant = 0; let target = 2
  while (guard++ < 40) {
    const nums = await matPageNums()
    const maxN = nums.length ? Math.max(...nums) : 0
    if (maxN < target) {
      if (maxN <= 1) break
      const rm = await matClickNum(maxN); if (rm !== 'ok') break
      await sleep(1200); continue
    }
    const before = acc.length
    const r = await matClickNum(target)
    if (r !== 'ok') break
    await sleep(1300)
    const p = await one(); acc.push(...(p.list || [])); cnt = p.cnt || cnt; pages.push(String(target))
    stagnant = acc.length === before ? stagnant + 1 : 0
    if (stagnant >= 3) break
    target++
  }
  const seen = new Set(); const list = []
  for (const a of acc) { if (seen.has(a.mid)) continue; seen.add(a.mid); delete a.len; list.push(a) }
  return { pages, count: list.length, cnt, list }
}
await openList()
if (!ONE) { try { await filterRunning() } catch (err) { logLine('FILTER-SKIP ' + String(err && err.message ? err.message : err).slice(0, 80)) } }
let plans = []
if (ONE) {
  await searchPlanId(ONE)
  plans = [ONE]
} else if (QUEUE) {
  plans = fs.readFileSync(QUEUE, 'utf8').split(/[\r\n]+/).map((s) => s.trim()).filter((s) => /^\d{10,}$/.test(s))
  if (SKIP && fs.existsSync(SKIP)) { const done = new Set(fs.readFileSync(SKIP, 'utf8').split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean)); const before = plans.length; plans = plans.filter((p) => !done.has(p)); logLine('SKIP-DONE ' + (before - plans.length)) }
  plans = plans.slice(0, MAX)
  logLine('QUEUE ' + plans.length + ' from ' + QUEUE)
} else {
  plans = (await enumerate()).map((r) => r.id)
}
logLine('PLANS ' + plans.length)

async function healthOk() {
  try { const v = await page.eval('1+1', 8000); return String(v) === '2' } catch (e) { return false }
}
async function recover() {
  logLine('RECOVER reload')
  try { await page.send('Page.reload', { ignoreCache: true }, 20000) } catch (e) {}
  await sleep(5000)
  try { await openList() } catch (e) { logLine('RECOVER-FAIL ' + String(e && e.message ? e.message : e).slice(0, 80)) }
}
let okN = 0; let errN = 0
const summary = []
for (let i = 0; i < plans.length; i++) {
  const pid = plans[i]
  const t1 = Date.now()
  try {
    if (i > 0) { if (!(await healthOk())) await recover(); else { try { await openList() } catch (e) { logLine('OPENLIST-ERR ' + String(e && e.message ? e.message : e).slice(0, 60)) } } }
    await searchPlanId(pid)
    const rowJson = await page.eval("(() => { const P = " + JSON.stringify(pid) + "; const tr = [...document.querySelectorAll('tbody tr')].find(r => (r.innerText||'').indexOf(P) >= 0); if (!tr) return 'null'; return (tr.innerText||'').replace(/[\\s\\u00a0]+/g,' ').trim().slice(0, 500) })()", 20000)
    const rowText = rowJson === 'null' ? '' : String(rowJson)
    const info = parseRowInfo(rowText)
    const stM = rowText.match(/(投放中|已暂停|审核中|待审核|删除中|已删除|扶持中)/); const status = stM ? stM[1] : '未知'
    if (status !== '投放中') { logLine('SKIP ' + pid + ' status=' + status); continue }
    const nameM = rowText.split(' ID')[0]
    await openDrawer(pid)
    const mat = await matScanAll()
    const rec = {
      snapId: SNAPID, ts: new Date().toISOString(), aavid: aavid, planId: pid, planName: (nameM || '').slice(0, 80),
      status: status, budget: info.budget, roi: info.roi, metric: info.metric, awemeCount: info.awemes,
      materialCount: mat.count || 0, matTotal: mat.cnt || '', pages: mat.pages || [],
      materials: mat.list || [],
    }
    fs.appendFileSync(JSONL, JSON.stringify(rec) + String.fromCharCode(10))
    okN++
    summary.push({ planId: pid, name: rec.planName, count: rec.materialCount, matTotal: rec.matTotal, metric: rec.metric, budget: rec.budget, roi: rec.roi })
    logLine('PLAN ' + pid + ' name=' + rec.planName + ' mats=' + rec.materialCount + ' ' + rec.matTotal + ' pages=' + JSON.stringify(rec.pages) + ' ' + ((Date.now() - t1) / 1000).toFixed(1) + 's')
    await closeDrawer()
  } catch (e) {
    errN++
    logLine('PLAN-ERR ' + pid + ' ' + String(e && e.message ? e.message : e).slice(0, 120))
    await key('Escape', 27); await sleep(600)
    if (!(await healthOk())) await recover()
  }
}
fs.writeFileSync(path.join(OUT, 'plans-' + STAMP + '.json'), JSON.stringify({ snapId: SNAPID, aavid: aavid, ts: new Date().toISOString(), ok: okN, err: errN, plans: summary }, null, 1))
logLine('DONE ok=' + okN + ' err=' + errN + ' jsonl=' + JSONL)
process.exit(errN > 0 && okN === 0 ? 1 : 0)
