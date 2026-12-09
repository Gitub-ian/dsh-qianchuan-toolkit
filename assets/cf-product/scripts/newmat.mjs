// newmat.mjs —— 达人新发布素材补投
// 用法:
//   node newmat.mjs scan  <aavid> [--days=7] [--max=999] [--plan=<计划ID>] [--skip-file=<清单>]
//   node newmat.mjs apply <aavid> [--days=7] [--max=999] [--plan=<计划ID>] [--force] [--skip-file=<清单>]
//   --skip-file：每行一个计划 ID，扫到就整条跳过（刚复制的计划不必读）
// 只勾「未勾选 且 发布时间在近 N 天」，超期未勾选不补（用户 2026-11-30 定）。
// 记录: QC_WORKDIR/newmat/records-<aavid>.csv 与 run-*.log
process.env.QC_CDP_PORT = process.env.QC_CDP_PORT || '9223'
import fs from 'node:fs'
import path from 'node:path'
import { connect, listPages } from '../../live-control/scripts/cdp-lib.mjs'

const argv = process.argv.slice(2)
const mode = argv[0]
const aavid = argv[1]
const argOf = (k, d) => { const x = argv.find((a) => a.startsWith('--' + k + '=')); return x ? x.split('=')[1] : d }
const DAYS = Number(argOf('days', '7'))
const MAX = Number(argOf('max', '999'))
const ONE = argOf('plan', '')
const FORCE = argv.includes('--force')
// 排除清单（2026-12-09 用户定）：刚复制、刚勾过素材的计划不必再读，整条跳过
const SKIP_FILE = argOf('skip-file', '')
const SKIP = new Set(SKIP_FILE && fs.existsSync(SKIP_FILE) ? fs.readFileSync(SKIP_FILE, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => /^\d{6,}$/.test(s)) : [])
const W = process.env.QC_WORKDIR || process.cwd()
const OUT = path.join(W, 'newmat')
fs.mkdirSync(OUT, { recursive: true })
// 素材库表单（在投素材库）：每次补素材顺手全量重刷该计划的真实素材集合
const MATLIB = path.join(W, 'align', 'matlib')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const T0 = Date.now()
const LOGF = path.join(OUT, 'run-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.log')
function logLine(s) { const line = '[' + new Date().toISOString().slice(11, 19) + '] ' + s; console.log(line); try { fs.appendFileSync(LOGF, line + '\n') } catch (e) {} }
const CSVF = path.join(OUT, 'records-' + aavid + '.csv')
if (!fs.existsSync(CSVF)) fs.writeFileSync(CSVF, '\uFEFF' + 'time,planId,planName,aweme,title,publishTime,mode' + String.fromCharCode(13) + String.fromCharCode(10))
const csv = (o) => fs.appendFileSync(CSVF, [new Date().toISOString(), o.planId, o.planName, o.aweme, o.title, o.publishTime, mode].map((x) => '"' + String(x || '').split('"').join('""') + '"').join(',') + String.fromCharCode(13) + String.fromCharCode(10))

const LIST_URL = 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + aavid + '&campaignType=1&uniTab=ad&marGoal=1&uniVideoTab=1&overallPromViewTab=plan'
const CARD = '.main-vmok-plugin-create-material-list-card-item'
const NAV = '.main-vmok-plugin-tabs__nav-list'

const pages = await listPages()
const cands = pages.filter((p) => p.type === 'page' && (p.url || '').indexOf('jinritemai') >= 0)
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
  await page.send('Page.navigate', { url: LIST_URL }, 25000)
  await sleep(1200)
  await waitJs("document.body.innerText.indexOf('计划视图') >= 0 || document.body.innerText.indexOf('商品自选') >= 0 || document.body.innerText.indexOf('全店托管') >= 0", 20000)
  await clickExact('计划视图'); await sleep(1200)
  await clickExact('商品自选')
  const ok = await waitJs("!![...document.querySelectorAll('input')].find(x => /回车搜索|计划名称|计划ID|计划 ID/.test(x.placeholder || ''))", 20000)
  logLine('LIST-READY ' + ok)
  await sleep(600)
}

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
const ROWS = "(() => { const T = (s) => (s || '').replace(/[\\s\\u00a0]+/g, ' ').trim(); const out = []; for (const tr of document.querySelectorAll('tbody tr')) { const t = T(tr.innerText); if (t.indexOf('ID') < 0) continue; const m = t.match(/ID[:：]\\s*(\\d{10,})/); if (!m) continue; const raw = t.split(' ID')[0]; const name = raw.replace(/^[[【]\s*(?:扶持中|已暂停|投放中|已删除|审核中|删除中|待审核)\s*[\]】]\s*/, ''); out.push({ id: m[1], name: name.slice(0, 60), run: t.indexOf('投放中') >= 0 }) } return JSON.stringify(out) })()"
async function pageRows() { try { return JSON.parse(await page.eval(ROWS, 20000)) } catch (e) { return [] } }
async function enumerate() {
  const all = []; const seen = new Set()
  for (let w = 0; w < 25; w++) { const rr = await pageRows(); if (rr.length) break; await sleep(800) }
  const first = await pageRows()
  logLine('ROWS first=' + first.length + (first.length ? ' sample=' + first[0].id : ''))
  for (let p = 0; p < 12; p++) {
    for (const r of await pageRows()) if (!seen.has(r.id)) { seen.add(r.id); all.push(r) }
    if (all.length >= MAX) break
    const np = await page.eval("(() => { const b = document.querySelector('li.aurora-qc-pagination-next'); if (!b) return 'none'; if (/disabled/.test(String(b.className || ''))) return 'disabled'; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }) })()", 20000)
    if (np === 'none' || np === 'disabled') break
    const pp = JSON.parse(np)
    await sleep(300)
    const p2 = await page.eval("(() => { const b = document.querySelector('li.aurora-qc-pagination-next'); if (!b) return 'none'; const r = b.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }) })()")
    const at = p2 === 'none' ? pp : JSON.parse(p2)
    const sigBefore = JSON.stringify(await pageRows())
    await mouse(at.x, at.y)
    for (let k = 0; k < 24; k++) { await sleep(250); const rr = await pageRows(); if (rr.length && JSON.stringify(rr) !== sigBefore) break }
  }
  return all.slice(0, MAX)
}

const SEARCH_INPUT = "(() => { const i = [...document.querySelectorAll('input')].find(x => /回车搜索|计划名称|计划ID/.test(x.placeholder || '')); return i ? 'ok' : 'noinput' })()"
const searchFill = (v) => "(() => { const i = [...document.querySelectorAll('input')].find(x => /回车搜索|计划名称|计划ID/.test(x.placeholder || '')); if (!i) return 'noinput'; const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; i.focus(); set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); set.call(i, " + JSON.stringify(v) + "); i.dispatchEvent(new Event('input', { bubbles: true })); return 'ok' })()"
const uniqRow = (p) => "(() => { const P = " + JSON.stringify(p) + "; const rs = [...document.querySelectorAll('tbody tr')].filter(r => { const t = r.innerText || ''; return /ID[:：]\\s*\\d{10,}/.test(t) && t.indexOf('每日预算') >= 0 && t.indexOf('素材ID') < 0 }); return rs.length === 1 && (rs[0].innerText || '').indexOf(P) >= 0 })()"
async function ensureList() {
  if (await page.eval(SEARCH_INPUT, 15000) === 'ok') { logLine('LIST-OK reuse'); return true }
  try { await openList(); return true } catch (e) { logLine('LIST-FAIL ' + String(e.message).slice(0, 80)); return false }
}
async function ensurePlanView() {
  const ROWSD = "(() => { const rs = [...document.querySelectorAll('tbody tr')].filter(r => (r.innerText||'').indexOf('每日预算') >= 0); return rs.length > 0 })()"
  for (let t = 0; t < 2; t++) {
    if (await page.eval(ROWSD, 15000)) return true
    try { await clickExact('计划视图') } catch (e) {}
    await sleep(600)
    try { await clickExact('商品自选') } catch (e) {}
    for (let i = 0; i < 8; i++) { await sleep(400); if (await page.eval(ROWSD, 15000)) return true }
  }
  return false
}
async function reloadList() {
  logLine('RELOAD list (reload)')
  try { await page.send('Page.reload', { ignoreCache: false }) } catch (e) {}
  await sleep(2500)
  for (let i = 0; i < 10; i++) { if (await page.eval(SEARCH_INPUT, 15000) === 'ok') break; await sleep(500) }
  if (await ensurePlanView()) { logLine('RELOAD planview-ok'); return }
  logLine('RELOAD fallback-openList')
  await openList()
}
const INPUT_VAL = "(() => { const i = [...document.querySelectorAll('input')].find(x => /输入计划名称|回车搜索/.test(x.placeholder || '')); return i ? i.value : 'noinput' })()"
const INPUT_FOCUS = "(() => { const i = [...document.querySelectorAll('input')].find(x => /输入计划名称|回车搜索/.test(x.placeholder || '')); if (!i) return 'noinput'; i.focus(); return document.activeElement === i ? 'focused' : 'lost' })()"
async function typeSearch(planId) {
  for (let k = 0; k < 3; k++) {
    const rect = await page.eval("(() => { const i = [...document.querySelectorAll('input')].find(x => /输入计划名称|回车搜索/.test(x.placeholder || '')); if (!i) return 'noinput'; const r = i.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }) })()", 15000)
    if (rect === "noinput") return "noinput"
    const p = JSON.parse(rect)
    const fo = await page.eval(INPUT_FOCUS, 15000)
    if (fo === "noinput") return "noinput"
    await mouse(p.x, p.y)
    await sleep(180)
    await page.eval(searchFill(""), 15000)
    const v0 = await page.eval(INPUT_VAL, 15000)
    if (String(v0) !== "") {
      await page.eval(INPUT_FOCUS, 15000)
      await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2, commands: ["selectAll"] })
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 })
      await key("Backspace", 8)
      await sleep(180)
    }
    await page.send("Input.insertText", { text: String(planId) })
    await sleep(320)
    const v = await page.eval(INPUT_VAL, 15000)
    if (String(v) === String(planId)) { await key("Enter", 13); return "ok" }
    logLine("TYPE-RETRY k=" + k + " val=" + v + " want=" + planId)
  }
  return "badtype"
}
async function searchPlanId(planId) {
  for (let att = 0; att < 2; att++) {
    if (att > 0) await reloadList()
    const r = await typeSearch(planId)
    if (r === 'ok' && (await waitJs(uniqRow(planId), 3000))) return
    logLine('SEARCH-MISS ' + planId + ' attempt=' + att + ' type=' + r)
  }
  throw new Error('搜索该 ID 没有出唯一 1 行: ' + planId)
}
async function openDrawer(planId) {
  const chip = await page.eval("(() => { const P = " + JSON.stringify(planId) + "; const tr = [...document.querySelectorAll('tbody tr')].find(r => (r.innerText||'').indexOf(P) >= 0); if (!tr) return 'norow'; const leaves = [...tr.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.innerText||'').trim().length > 0); const first = (tr.innerText||'').split(String.fromCharCode(10)).map(s => s.trim()).filter(Boolean)[0]; const el = leaves.find(e => e.innerText.trim() === first) || leaves.find(e => e.innerText.trim() === '素材'); if (!el) return 'nochip'; el.click(); return 'ok' })()")
  if (chip !== 'ok') throw new Error('打不开素材入口: ' + chip)
  if (!(await waitJs('document.body.innerText.indexOf("保障历史") >= 0', 15000))) throw new Error('详情抽屉未打开')
  await sleep(1200)
  const mt = await page.eval("(() => { const roots = [...document.querySelectorAll('*')].filter(e => { const t = e.innerText || ''; return t.indexOf('保障历史') >= 0 && t.indexOf('素材') >= 0 && t.length > 100 }); if (!roots.length) return 'noroot'; roots.sort((a,b) => a.innerText.length - b.innerText.length); const r = roots[0]; const lv = [...r.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.innerText||'').trim() === '素材'); if (!lv.length) return 'notab'; lv[0].click(); return 'ok' })()")
  if (mt !== 'ok') throw new Error('素材 tab: ' + mt)
  if (!(await waitJs('document.body.innerText.indexOf("素材来源") >= 0', 15000))) throw new Error('素材 tab 未就绪')
  await clickExact('自选素材')
  await waitJs("!![...document.querySelectorAll('*')].find(e => e.children.length === 0 && (e.innerText||'').trim() === '视频')", 8000)
  await clickExact('视频')
  const addLeaf = "!![...document.querySelectorAll('span,div,button')].find(e => e.children.length === 0 && (e.innerText||'').trim() === '添加视频' && e.getBoundingClientRect().width > 0)"
  if (!(await waitJs(addLeaf, 15000))) throw new Error('没有「添加视频」按钮')
  await sleep(300)
  const b = await clickExact('添加视频')
  if (b !== 'ok') throw new Error('点不到「添加视频」')
  if (!(await waitJs('/已选择\\s*\\d+\\/200/.test(document.body.innerText)', 20000))) throw new Error('「添加视频」弹窗未打开')
  for (let i = 0; i < 25; i++) { const ts = await accountTabs(); if (ts.length) break; await sleep(200) }
}
const TABS_JS = "(() => { const out = []; for (const l of document.querySelectorAll('" + NAV + "')) { for (const c of l.children) { const t = (c.innerText||'').trim(); if (t) out.push(t) } } return JSON.stringify([...new Set(out)]) })()"
async function accountTabs() { const t = JSON.parse(await page.eval(TABS_JS)); return t.filter((x) => ['我的视频', '上传视频', '其他视频'].indexOf(x) < 0) }
const CARDS_SIG = "(() => { const CARD = '" + CARD + "'; const ids = []; for (const c of document.querySelectorAll(CARD)) { const w = c.querySelector('[itemid]') || c; ids.push(w.getAttribute('itemid') || '') } return ids.slice(0, 8).join(',') })()"
const CARDS_JS = "(() => { const CARD = '" + CARD + "'; const out = []; const seen = new Set(); for (const c of document.querySelectorAll(CARD)) { const w = c.querySelector('[itemid]') || c; const id = w.getAttribute('itemid'); if (!id || seen.has(id)) continue; const r = c.getBoundingClientRect(); if (r.width < 10 || r.height < 10) continue; seen.add(id); const cb = c.querySelector('input[type=checkbox]'); const cls = /selected|checked/i.test(String(c.className || '')) ? 1 : 0; out.push({ id, ct: Number(w.getAttribute('createtime') || 0), title: String(w.getAttribute('title') || ''), uid: String(w.getAttribute('authoruid') || ''), sel: cb ? (cb.checked ? 1 : 0) : cls }) } return JSON.stringify(out) })()"
async function readCards() { try { return JSON.parse(await page.eval(CARDS_JS, 25000)) } catch (e) { return [] } }
const sigOf = (arr) => arr.slice(0, 6).map((c) => c.id).join(',') + '|' + arr.length
async function readCardsStable(prev) { let sig = '', same = 0, last = []; for (let i = 0; i < 40; i++) { const c = await readCards(); const s = sigOf(c); if (c.length > 0) { if (s === sig) same++; else { same = 0; sig = s } last = c; if (same >= 1 && (s !== prev || i >= 10)) return last } await sleep(180) } for (let i = 0; i < 3; i++) { await sleep(600); const c = await readCards(); if (c.length) return c } return last }
const SCROLLINFO = "(() => { const CARD = '" + CARD + "'; const c0 = document.querySelector(CARD); if (!c0) return '0'; let a = c0.parentElement, best = null; for (let i = 0; i < 10 && a; i++, a = a.parentElement) { const s = getComputedStyle(a); if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && a.scrollHeight > a.clientHeight + 20) { best = a; break } } if (!best) return '0'; best.setAttribute('data-qc-scroll', 'on'); return JSON.stringify({ h: best.scrollHeight, c: best.clientHeight }) })()"
const SCROLLTO = (v) => "(() => { const e = document.querySelector('[data-qc-scroll=on]'); if (!e) return 'no'; e.scrollTop = " + Number(v) + "; return 'ok' })()"
async function readAllCards(prev) {
  const cards = await readCardsStable(prev)
  const seen = new Set(cards.map((c) => c.id))
  try {
    const si = await page.eval(SCROLLINFO, 15000)
    if (si !== '0') {
      const info = JSON.parse(si)
      if (info.h > info.c + 20) {
        const steps = Math.min(12, Math.ceil(info.h / Math.max(200, info.c)) + 1)
        let extra = 0
        for (let i = 1; i <= steps; i++) {
          await page.eval(SCROLLTO(Math.round((info.h - info.c) * i / steps)), 15000)
          await sleep(240)
          for (const c of await readCards()) if (!seen.has(c.id)) { seen.add(c.id); cards.push(c); extra++ }
        }
        await page.eval(SCROLLTO(0), 15000)
        await sleep(180)
        if (extra) logLine('DEEP extra=' + extra + ' total=' + cards.length)
      }
    }
  } catch (e) { logLine('DEEP-ERR ' + String(e.message).slice(0, 80)) }
  return cards
}
const fmt = (ct) => new Date(ct * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ')
const nowSecF = () => Math.floor(Date.now() / 1000)
const WIN = DAYS * 86400

const cardPosFn = (id) => "(() => { const CARD = '" + CARD + "'; const id = " + JSON.stringify(id) + "; const cands = [...document.querySelectorAll(CARD)].filter(x => (x.querySelector('[itemid]') || x).getAttribute('itemid') === id); if (!cands.length) return { err: 'nocard' }; for (const c of cands) { const r = c.getBoundingClientRect(); if (r.width < 10 || r.height < 10) continue; const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2); if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue; const e = document.elementFromPoint(x, y); if (!e || !c.contains(e)) continue; return { x, y } } return { err: 'noclick' } })()"
const isSelFn = (id) => "(() => { const CARD = '" + CARD + "'; const id = " + JSON.stringify(id) + "; const c = [...document.querySelectorAll(CARD)].find(x => (x.querySelector('[itemid]') || x).getAttribute('itemid') === id); if (!c) return -1; if (/selected|checked/i.test(String(c.className || ''))) return 1; const cb = c.querySelector('input[type=checkbox]'); if (cb) return cb.checked ? 1 : 0; return -1 })()"
const SCROLL = "(() => { const roots = [...document.querySelectorAll('[class*=create-material]')]; const els = new Set(); for (const r of roots) { let a = r; for (let i = 0; i < 8 && a; i++, a = a.parentElement) els.add(a) } let n = 0; for (const el of els) { if (el === document.body || el === document.documentElement) continue; const rc = el.getBoundingClientRect(); if (!rc || rc.width < 10) continue; const s = getComputedStyle(el); if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 4) { el.scrollLeft = Math.min(el.scrollLeft + Math.round(el.clientWidth * 0.8), el.scrollWidth - el.clientWidth); n++ } if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 4 && el.clientHeight > 200) { el.scrollTop = Math.min(el.scrollTop + Math.round(el.clientHeight * 0.6), el.scrollHeight - el.clientHeight); n++ } } return n })()"

async function clickCards(ids) {
  let clicked = 0, already = 0, failed = []
  let pending = ids.slice()
  for (let pass = 0; pass < 10 && pending.length; pass++) {
    const next = []
    for (const id of pending) {
      if ((await page.eval(isSelFn(id))) === 1) { already++; continue }
      const p = await page.eval(cardPosFn(id))
      if (!p || p.err || typeof p.x !== 'number') { next.push(id); continue }
      await sleep(120)
      await mouse(p.x, p.y)
      clicked++
      let st = -1
      for (let i = 0; i < 8; i++) { st = await page.eval(isSelFn(id)); if (st === 1) break; await sleep(150) }
      if (st !== 1) failed.push(id)
    }
    if (!next.length) { pending = []; break }
    for (let k = 0; k < 2; k++) { await page.eval(SCROLL, 20000); await sleep(450) }
    pending = next
  }
  return { clicked, already, failed, skipped: pending.length }
}

const COUNTER = "(() => { const m = (document.body.innerText||'').match(/已选择\\s*(\\d+)\\/200/); return m ? Number(m[1]) : -1 })()"
async function clickCandidates(cands) {
  let clicked = 0; const failed = []
  let cnt = await page.eval(COUNTER, 15000)
  if (!(cnt >= 0)) cnt = 0
  for (const c of cands) {
    let done = false
    for (let a = 0; a < 3 && !done; a++) {
      if ((await page.eval(isSelFn(c.id))) === 1) { done = true; break }
      const p = await page.eval(cardPosFn(c.id))
      if (!p || p.err || typeof p.x !== "number") { await page.eval(SCROLL, 20000); await sleep(500); continue }
      await mouse(p.x, p.y)
      clicked++
      for (let i = 0; i < 12; i++) {
        await sleep(150)
        const now = await page.eval(COUNTER, 15000)
        if (now > cnt) { cnt = now; done = true; break }
        if ((await page.eval(isSelFn(c.id))) === 1) { if (now > cnt) cnt = now; done = true; break }
      }
    }
    if (!done) failed.push(c.id)
  }
  return { clicked: clicked, failed: failed, counter: cnt }
}
async function closeDrawer() {
  for (let i = 0; i < 3; i++) {
    const ok = await page.eval("(() => { const els = [...document.querySelectorAll('[aria-label=关闭], [class*=close-icon], [class*=drawer] [class*=close]')].filter(e => e.getBoundingClientRect().width > 0); if (!els.length) return 'none'; els[0].click(); return 'ok' })()")
    if (ok === 'ok') { await sleep(900); break }
    await key('Escape', 27); await sleep(700)
  }
  await sleep(600)
}

const SUBMIT_CANDS = "(() => { const out = []; for (const b of document.querySelectorAll('button')) { const t = (b.innerText || '').replace(/\s+/g, ''); if (t !== '确定') continue; const r = b.getBoundingClientRect(); if (r.width < 5 || r.height < 5) continue; if (b.offsetParent === null) continue; const dis = !!b.disabled || b.getAttribute('aria-disabled') === 'true' || /disabled/i.test(String(b.className || '')); let inPopup = false; let n = b; for (let i = 0; i < 8 && n; i++, n = n.parentElement) { if ((n.innerText || '').indexOf('已选择') >= 0) { inPopup = true; break } } out.push({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), dis, inPopup }) } return JSON.stringify(out) })()"
const SUBMIT_STATE = "(() => { const ls = [...document.querySelectorAll('button,span,div')].filter(e => e.children.length === 0 && (e.innerText||'').trim() === '确定' && e.getBoundingClientRect().width > 0); if (!ls.length) return 'none'; const b = ls[ls.length - 1]; const btn = b.closest('button') || b; const dis = !!btn.disabled || btn.getAttribute('aria-disabled') === 'true' || /disabled/i.test(String(btn.className || '')); return dis ? 'disabled' : 'enabled' })()"
async function tabClick(n) {
  return await page.eval("(() => { for (const l of document.querySelectorAll('" + NAV + "')) { for (const c of l.children) { if ((c.innerText||'').replace(/\\s+/g,' ').trim().includes(" + JSON.stringify(n) + ")) { c.click(); return 'ok' } } } return 'NOTAB' })()")
}
// 把某条计划的「全部卡片」（不只是本次要补的候选）覆盖写到 align/matlib/plan-<id>.json。
// 素材库表单由此生成：用户手工往计划里加/删的素材也会在这一步被发现（自动 prune）。
async function saveMatlib(lib) {
  try {
    fs.mkdirSync(MATLIB, { recursive: true })
    const f = path.join(MATLIB, 'plan-' + lib.planId + '.json')
    let prev = null
    try { prev = JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { prev = null }
    const prevSet = new Set()
    if (prev && Array.isArray(prev.awemes)) for (const a of prev.awemes) for (const c of (a.cards || [])) prevSet.add(String(c.vid))
    const nowSet = new Set()
    let cards = 0, sel = 0
    for (const a of lib.awemes) for (const c of a.cards) { nowSet.add(String(c.vid)); cards++; if (c.sel) sel++ }
    let added = 0, removed = 0
    for (const v of nowSet) if (!prevSet.has(v)) added++
    for (const v of prevSet) if (!nowSet.has(v)) removed++
    lib.diff = { prev: prevSet.size, added: added, removed: removed, cards: cards, sel: sel }
    const tmp = f + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(lib, null, 1))
    fs.renameSync(tmp, f)
    logLine('LIB-SYNC plan=' + lib.planId + ' awemes=' + lib.awemes.length + ' cards=' + cards + ' sel=' + sel + ' prev=' + prevSet.size + ' added=' + added + ' removed=' + removed)
  } catch (e) { logLine('LIB-ERR ' + lib.planId + ' ' + String(e.message).slice(0, 120)) }
}

const PLAN_MS = Number(process.env.QC_PLAN_MS || 180000)
async function scanPlan(plan) {
  const t0 = Date.now()
  const nowS = nowSecF()
  const over = (where) => { if (Date.now() - t0 > PLAN_MS) throw new Error('单条计划超时 ' + Math.round((Date.now() - t0) / 1000) + 's @' + where) }
  await searchPlanId(plan.id)
  let pname = plan.name
  try {
    const nm0 = await page.eval("(() => { const P = " + JSON.stringify(plan.id) + "; const tr = [...document.querySelectorAll('tbody tr')].find(r => (r.innerText||'').indexOf(P) >= 0); if (!tr) return ''; return ((tr.innerText||'').split(String.fromCharCode(10)).map(s => s.trim()).filter(Boolean)[0] || '') })()", 15000)
    if (nm0 && nm0.length > 1 && nm0.indexOf(plan.id) < 0) pname = nm0
  } catch (e) {}
  await openDrawer(plan.id)
  const names = await accountTabs()
  const rec = { planId: plan.id, planName: pname, accounts: [], cand: [], stale: 0, clicked: 0, failed: 0 }
  const lib = { planId: plan.id, planName: pname, aavid: aavid, syncedAt: new Date().toISOString(), source: 'material-popup', awemes: [] }
  let selTab = null
  let prevSig = ''
  for (const n of names) {
    const tk = await tabClick(n)
    if (tk !== 'ok') { logLine('TAB-FAIL ' + n + ' ' + tk); rec.tabFail = (rec.tabFail || 0) + 1; continue }
    const cards = await readAllCards(prevSig)
    prevSig = sigOf(cards)
    over('cards ' + n)
    logLine('ACCT-READ ' + n + ' cards=' + cards.length + ' recent10=' + cards.filter((c) => c.ct > 0 && nowS - c.ct <= 10 * 86400).length)
    const cand = cards.filter((c) => c.ct > 0 && nowS - c.ct <= WIN && c.sel !== 1)
    const stale = cards.filter((c) => c.ct > 0 && nowS - c.ct > WIN && c.sel !== 1).length
    rec.accounts.push({ name: n, cards: cards.length, sel: cards.filter((c) => c.sel === 1).length, cand: cand.length })
    lib.awemes.push({ name: n, cards: cards.map((c) => ({ vid: String(c.id), uid: String(c.uid || ''), title: String(c.title || ''), ct: Number(c.ct) || 0, sel: c.sel === 1 ? 1 : 0 })) })
    rec.stale += stale
    if (cand.length) {
      for (const c of cand) rec.cand.push({ aweme: n, id: c.id, title: c.title, ct: c.ct })
      if (mode === 'apply') {
        const r = await clickCandidates(cand)
        rec.clicked += r.clicked
        rec.failed += r.failed.length
        rec.selAfter = r.counter
        for (const c of cand) if (r.failed.indexOf(c.id) < 0) csv({ planId: plan.id, planName: pname, aweme: n, title: c.title, publishTime: fmt(c.ct) })
        logLine('ACCT-SEL ' + n + ' clicked=' + r.clicked + ' counter=' + r.counter + ' failed=' + r.failed.length)
        if (r.counter > 0 && !selTab) selTab = n
      }
    }
  }
  saveMatlib(lib)
  if (mode === 'apply' && rec.cand.length && !(rec.selAfter > 0)) {
    logLine('NO-PENDING-SELECTION counter=0 skip submit')
    await clickExact('取消'); await sleep(1200); await closeDrawer()
    rec.ms = Date.now() - t0
    return rec
  }
  if (mode === 'apply' && rec.cand.length) {
    logLine('SELECTED-TOTAL ' + (rec.selAfter || 0) + ' selTab=' + selTab)
    if (selTab) { await tabClick(selTab); await sleep(1500) }
    let pick = null
    for (let i = 0; i < 12; i++) {
      let cands = []
      try { cands = JSON.parse(await page.eval(SUBMIT_CANDS, 20000)) } catch (e) { cands = [] }
      if (i === 0 || !pick) logLine('SUBMIT-CANDS ' + JSON.stringify(cands))
      pick = cands.find((c) => c.inPopup && !c.dis) || cands.find((c) => !c.dis) || null
      if (pick) break
      await sleep(350)
    }
    if (!pick) throw new Error('确定按钮不可点（没有可用候选）')
    await mouse(pick.x, pick.y)
    logLine('SUBMIT ' + plan.id + ' at=' + pick.x + ',' + pick.y)
    let closed = 0
    for (let i = 0; i < 20; i++) { await sleep(200); closed = await page.eval("document.body.innerText.indexOf('已选择') >= 0 ? 0 : 1"); if (closed) break }
    logLine('POPUP-CLOSED ' + closed)
    if (!closed) throw new Error('提交后素材弹窗没关闭')
  } else {
    await clickExact('取消')
    await sleep(1200)
  }
  rec.ms = Date.now() - t0
  await closeDrawer()
  return rec
}

async function main() {
  if (mode !== 'scan' && mode !== 'apply') { logLine('用法: node newmat.mjs scan|apply <aavid> [--days=7] [--max=N] [--plan=ID]'); process.exit(2) }
  if (!aavid) { logLine('缺 aavid'); process.exit(2) }
  logLine('START mode=' + mode + ' aavid=' + aavid + ' days=' + DAYS + ' max=' + MAX + (ONE ? ' plan=' + ONE : ''))
  const stateF = path.join(OUT, 'state-' + aavid + '.json')
  const done = (fs.existsSync(stateF) && !FORCE) ? JSON.parse(fs.readFileSync(stateF, 'utf8')) : { done: [] }
  if (!done.done) done.done = []
  let plans = []
  if (ONE) plans = [{ id: ONE, name: '(--plan 指定)' }]
  else if (done.queue && done.queue.length && !FORCE) {
    plans = done.queue.map((x) => (typeof x === 'string' ? { id: x, name: '(--queue)' } : x))
    logLine('RESUME queue=' + plans.length + ' done=' + done.done.length)
  } else {
    await openList()
    try { await filterRunning(); logLine('FILTER-ONCE ok') } catch (e) { logLine('FILTER-ONCE fail ' + String(e.message).slice(0, 60)) }
    plans = await enumerate()
    plans = plans.filter((p) => p.run !== false)
    logLine('PLANS-RUNNING ' + plans.length)
    done.queue = plans
    try { fs.writeFileSync(stateF, JSON.stringify(done, null, 1)) } catch (e) {}
  }
  logLine('PLANS ' + plans.length)
  if (plans.length && !(await ensureList())) throw new Error('列表页不可用')
  let ok = 0; const errs = []
  for (const p of plans) {
    if (done.done.indexOf(p.id) >= 0) { logLine('SKIP ' + p.id); continue }
    if (SKIP.has(String(p.id))) { logLine('SKIP-FILE ' + p.id); continue }
    try {
      const r = await scanPlan(p)
      ok++
      if (mode === 'apply') { done.done.push(p.id); fs.writeFileSync(stateF, JSON.stringify(done, null, 1)) }
      logLine('PLAN ' + p.id + ' accounts=' + r.accounts.length + ' cand=' + r.cand.length + ' clicked=' + r.clicked + ' failed=' + r.failed + ' stale=' + r.stale + ' ' + (r.ms / 1000).toFixed(1) + 's ' + JSON.stringify(r.accounts.map((a) => a.name + ':' + a.cand)))
    } catch (e) {
      const msg = String(e.message).slice(0, 160)
      errs.push({ id: p.id, err: msg })
      logLine('PLAN-ERR ' + p.id + ' ' + msg)
      try { await clickExact('取消'); await closeDrawer() } catch (e2) {}
    }
  }
  logLine('DONE ok=' + ok + ' err=' + errs.length + ' records=' + CSVF)
  if (errs.length) logLine('ERRS ' + JSON.stringify(errs))
  process.exit(0)
}
await main()
