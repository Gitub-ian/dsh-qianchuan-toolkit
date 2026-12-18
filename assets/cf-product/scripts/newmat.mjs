// newmat.mjs —— 达人新发布素材补投
// 用法:
//   node newmat.mjs scan  <aavid> [--days=30] [--max=999] [--plan=<计划ID>] [--acct=<号A,号B>] [--skip-file=<清单>] [--submit-at=195]
//   node newmat.mjs apply <aavid> [--days=30] [--max=999] [--plan=<计划ID>] [--acct=<号A,号B>] [--force] [--skip-file=<清单>] [--submit-at=195]
//   --acct=<抖音号名>：定点补，可多次或逗号分隔，只读勾这些号（2026-12-09 用户定）
//   --skip-file：每行一个计划 ID，扫到就整条跳过（刚复制的计划不必读）
// 勾选范围（用户 2026-12-09 调整）：未勾选 且（发布时间在近 N 天 ∪ 标题命中白名单），用来兜住复制计划时漏勾的素材。
// 记录: QC_WORKDIR/newmat/records-<aavid>.csv 与 run-*.log
process.env.QC_CDP_PORT = process.env.QC_CDP_PORT || '9223'
import fs from 'node:fs'
import path from 'node:path'
import { connect, listPages } from './cdpconn.mjs'
import { classify, loadRule, RECENT_DAYS, FALLBACK_TOP, isCand, pickFallback } from './selrule.mjs'
// 1.1.25：等卡统一走 matcards.mjs（复制/补素材/定点补同一实现）
import { waitCards as matWait } from './matcards.mjs'
import { ensureProductList } from './listtab.mjs'

//   node newmat.mjs enum  <aavid>  只枚举列表在投计划写 align/plans-live-<ts>.json（不点素材，1.1.44）
const argv = process.argv.slice(2)
const mode = argv[0]
const aavid = argv[1]
const argOf = (k, d) => { const x = argv.find((a) => a.startsWith('--' + k + '=')); return x ? x.split('=')[1] : d }
// 1.1.35: 默认窗口 7 天 -> 30 天（用户 2026-12-15 定）
const DAYS = Number(argOf('days', String(RECENT_DAYS)))
const MAX = Number(argOf('max', '999'))
const ONE = argOf('plan', '')
const FORCE = argv.includes('--force')
// 1.1.40：单次提交上限——平台「已选择 N/200」超 200 张点确定不生效，累计到该数就提交
const SUBMIT_AT = Math.max(1, Number(argOf('submit-at', '195')) || 195)
// 排除清单（2026-12-09 用户定）：刚复制、刚勾过素材的计划不必再读，整条跳过
const SKIP_FILE = argOf('skip-file', '')
const SKIP = new Set(SKIP_FILE && fs.existsSync(SKIP_FILE) ? fs.readFileSync(SKIP_FILE, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => /^\d{6,}$/.test(s)) : [])
// 定点补（2026-12-09 用户定）：--acct=抖音号名，可多次或逗号分隔；只读勾这些号，其余 tab 不读不勾
const ACCT = new Set(argv.filter((a) => a.startsWith("--acct=")).flatMap((a) => a.slice(7).split(",")).map((s) => s.trim()).filter(Boolean))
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

// 1.1.65（用户 2026-12-18）：点名 --plan 但没带 --acct 时，先读本轮未完成清单 partial-<aavid>.json，
// 只补上次没补上的号；没有清单才按全量号扫，并先打 ACCT-SCAN-ALL 让调用方一眼看见。
if (mode === "apply" && ONE && !ACCT.size) {
  const pf = path.join(OUT, "partial-" + aavid + ".json")
  let used = false
  try {
    const pj = JSON.parse(fs.readFileSync(pf, "utf8"))
    const hit = (pj.plans || []).find((x) => String(x.id) === String(ONE))
    const accts = (hit && hit.accts) || []
    if (!hit) logLine("ACCT-PARTIAL-MISS plan=" + ONE + " 清单里没有这条计划 → 本次按全量号扫")
    else if (accts.length) { accts.forEach((n) => ACCT.add(String(n))); used = true; logLine("ACCT-FROM-PARTIAL plan=" + ONE + " accts=" + accts.length + " " + accts.join(",")) }
    else logLine("ACCT-PARTIAL-EMPTY plan=" + ONE + " 清单里没记到具体号（reasons=" + ((hit.reasons || []).join("+")) + "）→ 本次按全量号扫")
  } catch (e) { logLine("ACCT-NO-PARTIAL plan=" + ONE + " 无未完成清单 → 本次按全量号扫") }
  if (!used) logLine("ACCT-SCAN-ALL plan=" + ONE + " 无号表，本次全扫该计划所有抖音号（要定点就带 --acct=号A,号B）")
}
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
  // 1.1.45：乘方所有操作都必须在「商品自选」里（用户 2026-12-16 定）——统一切 tab + 三重校验，失败截图抛错，不再静默 0 行
  await ensureProductList(page, { log: logLine, sleep, shotPath: path.join(OUT, 'listtab-fail-' + Date.now() + '.png') })
  logLine('LIST-READY 商品自选')
  await sleep(600)
}

// 1.1.67（用户 2026-12-18）：筛选项定位先滚进视口并校验命中——横幅常驻不靠关它，靠滚+校验规避
const STATUSBOX = "(() => { const T = (s) => (s || '').replace(/[\\s]+/g, ' ').trim(); const ls = [...document.querySelectorAll('*')].filter((x) => { if (x.closest('tbody')) return false; const t = T(x.innerText); return t === '请筛选计划状态' || t === '投放中' || t === '已暂停' }); if (!ls.length) return null; const leaf = ls[ls.length - 1]; const txt = T(leaf.innerText); let n = leaf; for (let i = 0; i < 5 && n; i++) { const r = n.getBoundingClientRect(); if (r.width > 120 && r.height > 18) break; n = n.parentElement } if (!n) n = leaf; try { n.scrollIntoView({ block: 'center' }) } catch (e) {} const r2 = n.getBoundingClientRect(); const x = Math.round(r2.x + r2.width / 2), y = Math.round(r2.y + r2.height / 2); const e = document.elementFromPoint(x, y); const hit = !!e && (e === n || n.contains(e) || e.contains(n)); const cover = hit ? '' : (T((e && (e.innerText || e.textContent)) || '') || ((e && e.tagName) || 'none')); return { x: x, y: y, text: txt, hit: hit, cover: cover.slice(0, 60) } })()"
// 1.1.67：下拉不再用 ArrowDown+Enter（对自定义下拉不可靠），改成点选项「投放中」，同样做命中校验
const OPTION_FIND = "(() => { const T = (s) => (s || '').replace(/[\\s]+/g, ' ').trim(); const ls = [...document.querySelectorAll('*')].filter((x) => { if (x.closest('tbody')) return false; if (T(x.innerText) !== '投放中') return false; if (x.querySelector('*')) return false; const r = x.getBoundingClientRect(); return r.width > 8 && r.height > 8 && r.top >= 0 && r.bottom <= innerHeight }); if (!ls.length) return null; const n = ls[ls.length - 1]; const r = n.getBoundingClientRect(); const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2); const e = document.elementFromPoint(x, y); const hit = !!e && (e === n || n.contains(e) || e.contains(n)); return { x: x, y: y, hit: hit } })()"
async function filterRunning() {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const box = await page.eval(STATUSBOX, 20000)
    if (!box) throw new Error('找不到计划状态筛选框')
    logLine('FILTER-CHIP attempt=' + attempt + ' chip=' + box.text + ' hit=' + (box.hit ? 1 : 0) + (box.hit ? '' : ' cover=' + String(box.cover || '-').slice(0, 40)))
    if (box.text === '投放中') return
    if (!box.hit) { await key('Escape', 27); await sleep(600); continue }
    await mouse(box.x, box.y)
    await sleep(900)
    let picked = false
    for (let i = 0; i < 8; i++) {
      const op = await page.eval(OPTION_FIND, 20000)
      if (op && op.hit) { await mouse(op.x, op.y); picked = true; break }
      if (op) logLine('FILTER-OPT-cover attempt=' + attempt + ' i=' + i)
      await sleep(300)
    }
    if (!picked) logLine('FILTER-OPT-miss attempt=' + attempt)
    let box2 = null
    for (let i = 0; i < 12; i++) { await sleep(300); box2 = await page.eval(STATUSBOX, 20000); if (box2 && box2.text === '投放中') break }
    logLine('FILTER-AFTER attempt=' + attempt + ' chip=' + (box2 ? box2.text : 'nochip') + ' picked=' + (picked ? 1 : 0))
    if (box2 && box2.text === '投放中') return
    await key('Escape', 27); await sleep(700)
  }
  throw new Error('状态筛选没切到投放中（2 次尝试失败）')
}
const ROWS = "(() => { const T = (s) => (s || '').replace(/[\\s\\u00a0]+/g, ' ').trim(); const out = []; for (const tr of document.querySelectorAll('tbody tr')) { const t = T(tr.innerText); if (t.indexOf('ID') < 0) continue; const m = t.match(/ID[:：]\\s*(\\d{10,})/); if (!m) continue; const raw = t.split(' ID')[0]; const name = raw.replace(/^[[【]\s*(?:扶持中|已暂停|投放中|已删除|审核中|删除中|待审核)\s*[\]】]\s*/, ''); out.push({ id: m[1], name: name.slice(0, 60), run: t.indexOf('投放中') >= 0 }) } return JSON.stringify(out) })()"
async function pageRows() { try { return JSON.parse(await page.eval(ROWS, 20000)) } catch (e) { return [] } }
// 1.1.53b：读分页条「共 N 条记录」，读到的条数 < N 说明翻页被挡（弹窗/遮罩），也算没成功
const TOTAL_JS = "(() => { const t = (document.body.innerText || '').replace(/\\s+/g, ''); const m = t.match(/共(\\d+)条记录/); return m ? m[1] : '' })()"
async function pageTotal() { try { const v = await page.eval(TOTAL_JS, 15000); return Number(v || 0) || 0 } catch (e) { return 0 } }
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
    const p2 = await page.eval("(() => { const b = document.querySelector('li.aurora-qc-pagination-next'); if (!b) return 'none'; try { b.scrollIntoView({ block: 'center' }) } catch (e) {} const r = b.getBoundingClientRect(); const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2); const e = document.elementFromPoint(x, y); const hit = !!e && (e === b || b.contains(e) || e.contains(b)); return JSON.stringify({ x: x, y: y, hit: hit, cover: hit ? '' : String(((e && (e.innerText || e.textContent)) || (e && e.tagName) || 'none')).replace(/\\s+/g, ' ').slice(0, 40) }) })()")
    const at = p2 === 'none' ? pp : JSON.parse(p2)
    if (at.hit === false) { logLine('BLOCKED-BY ' + (at.cover || '?') + ' @page-next 翻页中止'); break }
    const sigBefore = JSON.stringify(await pageRows())
    await mouse(at.x, at.y)
    for (let k = 0; k < 24; k++) { await sleep(250); const rr = await pageRows(); if (rr.length && JSON.stringify(rr) !== sigBefore) break }
  }
  return all.slice(0, MAX)
}

const SEARCH_INPUT = "(() => { const i = [...document.querySelectorAll('input')].find(x => (/回车搜索|计划名称|计划ID/.test(x.placeholder || '') && !/1-50|计划名称，/.test(x.placeholder || ''))); return i ? 'ok' : 'noinput' })()"
const searchFill = (v) => "(() => { const i = [...document.querySelectorAll('input')].find(x => (/回车搜索|计划名称|计划ID/.test(x.placeholder || '') && !/1-50|计划名称，/.test(x.placeholder || ''))); if (!i) return 'noinput'; const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set; i.focus(); set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); set.call(i, " + JSON.stringify(v) + "); i.dispatchEvent(new Event('input', { bubbles: true })); return 'ok' })()"
const uniqRow = (p) => "(() => { const P = " + JSON.stringify(p) + "; const rs = [...document.querySelectorAll('tbody tr')].filter(r => { const t = r.innerText || ''; return /ID[:：]\\s*\\d{10,}/.test(t) && t.indexOf('每日预算') >= 0 && t.indexOf('素材ID') < 0 }); return rs.length === 1 && (rs[0].innerText || '').indexOf(P) >= 0 })()"
// 1.1.67（用户 2026-12-18）：每组开始前先确认列表页干净——搜索框在视口内、且中心点真被搜索框命中；
// 不干净（上次抽屉半开/遮罩残留/停在详情页）就 Esc+关抽屉最多 2 轮，仍脏直接重载列表页重建
const LIST_STATE = "(() => { const T = (s) => (s || '').replace(/[\\s]+/g, ' ').trim(); const inp = [...document.querySelectorAll('input')].find(x => (/回车搜索|计划名称|计划ID/.test(x.placeholder || '') && !/1-50|计划名称，/.test(x.placeholder || ''))); const out = { href: location.href, hasInput: !!inp, hit: false, cover: '', drawer: false }; if (!inp) return JSON.stringify(out); const r = inp.getBoundingClientRect(); if (r.width < 40 || r.height < 10 || r.bottom < 0 || r.top > innerHeight) { out.cover = 'input-out-of-view'; return JSON.stringify(out) } const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2); const e = document.elementFromPoint(x, y); out.hit = !!e && (e === inp || inp.contains(e) || e.contains(inp)); if (!out.hit) out.cover = (T((e && (e.innerText || e.textContent)) || '') || ((e && e.tagName) || 'none')).slice(0, 50); out.drawer = T(document.body.innerText).indexOf('保障历史') >= 0; return JSON.stringify(out) })()"
async function listState() { try { return JSON.parse(await page.eval(LIST_STATE, 20000) || '{}') } catch (e) { return {} } }
async function ensureListReady() {
  for (let t = 1; t <= 2; t++) {
    const st = await listState()
    if (/overall-prom/.test(String(st.href || '')) && st.hasInput && st.hit) { logLine('LIST-READY reuse'); return true }
    logLine('LIST-DIRTY t=' + t + ' href=' + String(st.href || '').slice(0, 70) + ' input=' + (st.hasInput ? 1 : 0) + ' hit=' + (st.hit ? 1 : 0) + ' drawer=' + (st.drawer ? 1 : 0) + ' cover=' + String(st.cover || '-').slice(0, 40))
    if (st.drawer || st.hasInput) { try { await closeDrawer() } catch (e) {} }
    try { await key('Escape', 27) } catch (e) {}
    await sleep(800)
  }
  const st2 = await listState()
  if (/overall-prom/.test(String(st2.href || '')) && st2.hasInput && st2.hit) { logLine('LIST-READY reuse(closed)'); return true }
  logLine('LIST-READY reload')
  await page.send('Page.navigate', { url: LIST_URL }, 25000)
  await sleep(1500)
  await waitJs("document.body.innerText.indexOf('计划视图') >= 0 || document.body.innerText.indexOf('商品自选') >= 0 || document.body.innerText.indexOf('全店托管') >= 0", 20000)
  try { await ensureProductList(page, { log: logLine, sleep, shotPath: path.join(OUT, 'listtab-fail-' + Date.now() + '.png') }) } catch (e) { logLine('LIST-READY tabfail ' + String(e.message).slice(0, 80)) }
  await sleep(600)
  return true
}
async function ensureList() {
  try { return await ensureListReady() } catch (e) { logLine('LIST-FAIL ' + String(e.message).slice(0, 80)); return false }
}
async function ensurePlanView() {
  const ROWSD = "(() => { const rs = [...document.querySelectorAll('tbody tr')].filter(r => (r.innerText||'').indexOf('每日预算') >= 0); return rs.length > 0 })()"
  for (let t = 0; t < 2; t++) {
    if (await page.eval(ROWSD, 15000)) return true
    try { await ensureProductList(page, { log: logLine, sleep }) } catch (e) { logLine('LISTTAB ensurePlanView ' + String(e.message).slice(0, 80)) }
    await sleep(600)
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
const INPUT_VAL = "(() => { const i = [...document.querySelectorAll('input')].find(x => (/输入计划名称|回车搜索/.test(x.placeholder || '') && !/1-50|计划名称，/.test(x.placeholder || ''))); return i ? i.value : 'noinput' })()"
const INPUT_FOCUS = "(() => { const i = [...document.querySelectorAll('input')].find(x => (/输入计划名称|回车搜索/.test(x.placeholder || '') && !/1-50|计划名称，/.test(x.placeholder || ''))); if (!i) return 'noinput'; i.focus(); return document.activeElement === i ? 'focused' : 'lost' })()"
async function typeSearch(planId) {
  for (let k = 0; k < 3; k++) {
    // 1.1.67：搜索框先滚进视口并校验命中；被横幅/遮罩盖住时不盲点（JS focus 已经能收键，命中失败只记日志）
    const rect = await page.eval("(() => { const i = [...document.querySelectorAll('input')].find(x => (/输入计划名称|回车搜索/.test(x.placeholder || '') && !/1-50|计划名称，/.test(x.placeholder || ''))); if (!i) return 'noinput'; try { i.scrollIntoView({ block: 'center' }) } catch (e) {} const r = i.getBoundingClientRect(); const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2); const e = document.elementFromPoint(x, y); const hit = !!e && (e === i || i.contains(e) || e.contains(i)); const cover = hit ? '' : String((e && (e.innerText || e.textContent)) || (e && e.tagName) || 'none').replace(/\\s+/g, ' ').slice(0, 40); return JSON.stringify({ x: x, y: y, hit: hit, cover: cover }) })()", 15000)
    if (rect === "noinput") return "noinput"
    const p = JSON.parse(rect)
    const fo = await page.eval(INPUT_FOCUS, 15000)
    if (fo === "noinput") return "noinput"
    if (p.hit === false) logLine('BLOCKED-BY ' + (p.cover || '?') + ' @search-input（改用 JS focus）')
    else await mouse(p.x, p.y)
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
  // 1.1.47：打字前先确认当前是计划列表页（不能在 create-ad 编辑页）——否则计划ID会被填进「计划名称」输入框
  const href = await page.eval('location.href', 15000).catch(() => '')
  if (/create-ad/.test(String(href)) || !/overall-prom/.test(String(href))) {
    logLine('SEARCH-GUARD 不在列表页 ' + String(href).slice(0, 90) + ' → openList')
    await openList()
  }
  for (let att = 0; att < 2; att++) {
    if (att > 0) await reloadList()
    const r = await typeSearch(planId)
    if (r === 'ok' && (await waitJs(uniqRow(planId), 3000))) return
    logLine('SEARCH-MISS ' + planId + ' attempt=' + att + ' type=' + r)
  }
  // 1.1.68（用户 2026-12-18 批准）：两次都搜不到时，先重载列表再搜一次——成片 SEARCH-MISS 多为列表状态腐坏
  logLine('SEARCH-RELOAD ' + planId + ' 重载列表后重搜一次')
  await reloadList()
  const r3 = await typeSearch(planId)
  if (r3 === 'ok' && (await waitJs(uniqRow(planId), 3000))) { logLine('SEARCH-RELOAD-OK ' + planId); return }
  logLine('SEARCH-MISS-FINAL ' + planId + ' type=' + r3)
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
  // 1.1.9：文字「已选择 N/200」在抽屉滑入时就有，不能当就绪信号——等素材网格停稳再读卡
  await drawerSettled(12000)
  await resetScroll()
  for (let i = 0; i < 25; i++) { const ts = await accountTabs(); if (ts.length) break; await sleep(200) }
}
const TABS_JS = "(() => { const out = []; for (const l of document.querySelectorAll('" + NAV + "')) { for (const c of l.children) { const t = (c.innerText||'').trim(); if (t) out.push(t) } } return JSON.stringify([...new Set(out)]) })()"
async function accountTabs() { const t = JSON.parse(await page.eval(TABS_JS)); return t.filter((x) => ['我的视频', '上传视频', '其他视频'].indexOf(x) < 0) }
// 1.1.9（2026-12-09）：与复制链路 pick-all.mjs 对齐。弹窗刚打开时还在从右侧滑入、切号后网格会重排，
// 卡片坐标会落在视口外（实测 x=1960/2133/2305，视口 1920）——先等落定 + 把横向滚动容器拉回最左，再取坐标。
const RESET_SCROLL = "(() => { let n = 0; for (const el of document.querySelectorAll('*')) { const s = getComputedStyle(el); if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 4) { if (el.scrollLeft !== 0) { el.scrollLeft = 0; n++ } } } return n })()"
async function resetScroll() {
  try { const n = Number(await page.eval(RESET_SCROLL, 15000)); if (n > 0) logLine('RESET-SCROLL ' + n); return n } catch (e) { return 0 }
}
// 1.1.11：弹窗 DOM 里有多份同构副本（实测同时存在 x=820 与 x=1936 两个），必须取「可见面积最大」的那份，
// 否则会拿隐藏副本的坐标误判「弹窗在视口外」。
const PANEL_RECT = "(() => { const els = [...document.querySelectorAll('.main-vmok-plugin-create-material-list')]; if (!els.length) return 'none'; let best = null, bestArea = 0; for (const el of els) { const r = el.getBoundingClientRect(); const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0); const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0); const a = (w > 0 && h > 0) ? w * h : 0; if (a > bestArea) { bestArea = a; best = { x: Math.round(r.x), w: Math.round(r.width) } } } if (!best) return 'none'; return JSON.stringify({ x: best.x, w: best.w, n: els.length, area: Math.round(bestArea) }) })()"
async function drawerSettled(maxMs) {
  const t0 = Date.now(); let prev = ''; let same = 0
  while (Date.now() - t0 < (maxMs || 12000)) {
    const r = await page.eval(PANEL_RECT, 15000)
    if (r !== 'none') {
      const pr = JSON.parse(r)
      const vw = Number(await page.eval('innerWidth')) || 0
      // 1.1.10：素材弹窗整体停在视口右侧外（实测 x=1936 / 视口 1920）时卡片坐标全部无效，
      // 复制链路遇到这种情况是关标签重开；这里直接报错，避免逐卡空转 8s 把整条计划拖到超时。
      if (vw > 0 && pr.x >= vw - 20) {
        logLine('DRAWER-OFFSCREEN x=' + pr.x + ' w=' + pr.w + ' vp=' + vw)
        throw new Error('素材弹窗在视口外（x=' + pr.x + '），需重开标签后重试')
      }
      if (r === prev) same++
      else { same = 0; prev = r }
      if (same >= 1) { logLine('WAIT-DRAWER ' + r + ' ' + (Math.round((Date.now() - t0) / 100) / 10) + 's'); return true }
    }
    await sleep(400)
  }
  logLine('WAIT-DRAWER timeout ' + prev)
  return false
}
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
// 1.1.24（2026-12-11 实测）卡片是一次性全渲染：30 张卡的号也是 0→30 一步到位，滚到底新增 0 张；
// 空号 1.45–1.67 秒就出现「暂无可选视频」文案，非空号一次都不会闪。所以读卡不用滚动，等服务端给结果即可。
const WAIT_MS = Number(process.env.QC_WAIT_MS || 6000)
// 等这个号的卡出来：出现卡就走；空状态文案 + 0 卡 → 判空；超时才回落老逻辑（不静默跳过）
async function waitCards(maxMs) {
  return await matWait({ ev: (e) => page.eval(e, 25000) }, { maxMs: maxMs || WAIT_MS })
}
const fmt = (ct) => new Date(ct * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ')
const nowSecF = () => Math.floor(Date.now() / 1000)
const WIN = DAYS * 86400

// 白名单（用户 2026-12-09 定）：补新素材的勾选范围 =「近 N 天新发布」∪「标题命中白名单」，
// 目的是兜住复制计划时漏勾的素材（漏勾的多发布于 7 天以前，只按近 7 天补不回来）。
const normTitle = (s) => String(s == null ? '' : s).replace(/[\s\u00a0#＃]+/g, '')
function loadWhitelist() {
  const a = argv.find((x) => String(x).indexOf("--whitelist=") === 0)
  let file = a ? a.slice("--whitelist=".length) : (process.env.QC_WHITELIST || "")
  if (!file) {
    try {
      const dir = path.join(W, "align")
      const ls = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^whitelist-.*.json$/.test(x)).sort() : []
      if (ls.length) file = path.join(dir, ls[ls.length - 1])
    } catch (e) {}
  }
  if (!file) { logLine("WL-NONE 未找到白名单文件，本次只按近 " + DAYS + " 天补"); return { file: "", set: new Set(), rule: null } }
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"))
    const set = new Set(Object.keys(j.titles || {}).map(normTitle).filter(Boolean))
    const rule = loadRule(j)
    logLine("WL " + path.basename(file) + " titles=" + set.size + " rows=" + rule.size + " key=" + (rule.size ? "title+ct" : "title-only"))
    return { file, set, rule }
  } catch (e) { logLine("WL-ERR " + path.basename(file) + " " + String(e.message).slice(0, 60)); return { file: "", set: new Set(), rule: null } }
}
const WL = loadWhitelist()
// 1.1.16：判据 = 标题 + 发布时间消歧（selrule.mjs）；旧白名单文件没有 rows 时回落纯标题
const clsOfCard = (c) => {
  if (WL.rule && WL.rule.map && WL.rule.map.size) return classify(WL.rule, c.title, c.ct).cls
  return (WL.set.size > 0 && !!c.title && WL.set.has(normTitle(c.title))) ? "wl" : "mid"
}
const isWL = (c) => clsOfCard(c) === "wl"
const cardPosFn = (id) => "(() => { const CARD = '" + CARD + "'; const id = " + JSON.stringify(id) + "; const cands = [...document.querySelectorAll(CARD)].filter(x => (x.querySelector('[itemid]') || x).getAttribute('itemid') === id); if (!cands.length) return { err: 'nocard' }; for (const c of cands) { const r = c.getBoundingClientRect(); if (r.width < 10 || r.height < 10) continue; const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2); if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue; const e = document.elementFromPoint(x, y); if (!e || !c.contains(e)) continue; return { x, y } } return { err: 'noclick' } })()"
const isSelFn = (id) => "(() => { const CARD = '" + CARD + "'; const id = " + JSON.stringify(id) + "; const c = [...document.querySelectorAll(CARD)].find(x => (x.querySelector('[itemid]') || x).getAttribute('itemid') === id); if (!c) return -1; if (/selected|checked/i.test(String(c.className || ''))) return 1; const cb = c.querySelector('input[type=checkbox]'); if (cb) return cb.checked ? 1 : 0; return -1 })()"
// 卡不在视口里（素材弹窗第二屏/横向滚动区外）时先滚进可见区再取坐标，否则点击落空（2026-12-09 照 1.1.6 复制链路补）
const SCROLLCARD = (id) => "(() => { const CARD = '" + CARD + "'; const id = " + JSON.stringify(id) + "; const cands = [...document.querySelectorAll(CARD)].filter(x => (x.querySelector('[itemid]') || x).getAttribute('itemid') === id); if (!cands.length) return 'nocard'; const v = cands.filter(x => { const r = x.getBoundingClientRect(); return r.width >= 10 && r.height >= 10 }); if (!v.length) return 'tiny'; for (const c of v) { const r = c.getBoundingClientRect(); if (r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth) return 'inview'; try { c.scrollIntoView({ block: 'center', inline: 'center' }) } catch (e) { c.scrollIntoView() } } return 'scrolled' })()"
// 批量读真实选中态（id → 1/0/-1）：点完按实际状态记账，不再把「点过」当「勾上」
const SELMAP = "(() => { const SEL = /selected|checked/i, UN = /(un|dis)selected|unchecked|not-selected/i; const k = (e) => String(e.className || ''); const f = (c) => { if (SEL.test(k(c)) && !UN.test(k(c))) return 1; const cb = c.querySelector('input[type=checkbox],input[type=radio]'); if (cb) return cb.checked ? 1 : 0; const ac = c.getAttribute('aria-checked'); if (ac === 'true') return 1; if (ac === 'false') return 0; for (const d of c.querySelectorAll('*')) { const kk = k(d); if (SEL.test(kk) && !UN.test(kk)) return 1 } return -1 }; const out = {}; for (const c of document.querySelectorAll('" + CARD + "')) { const w = c.querySelector('[itemid]') || c; const id = w.getAttribute('itemid'); if (!id) continue; const r = c.getBoundingClientRect(); if (r.width < 10 || r.height < 10) continue; const s = f(c); if (out[id] === undefined || (s === 1 && out[id] !== 1)) out[id] = s } return JSON.stringify(out) })()"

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
      await page.eval(SCROLLCARD(c.id), 15000)
      await sleep(180)
      let p = await page.eval(cardPosFn(c.id))
      if (!p || p.err || typeof p.x !== "number") {
        // 1.1.9：卡片暂时在视口外/网格重排中时，最多等 8s 重取坐标（与复制链路一致），仍不行才记失败
        const tw = Date.now()
        while (Date.now() - tw < 8000) {
          await page.eval(SCROLL, 20000); await resetScroll(); await sleep(400)
          p = await page.eval(cardPosFn(c.id))
          if (p && !p.err && typeof p.x === 'number') break
        }
      }
      if (!p || p.err || typeof p.x !== "number") {
        // 1.1.10：勾选中途弹窗滑到视口外，同上——直接报错，不空转
        const pr2 = await page.eval(PANEL_RECT, 15000)
        const vw2 = Number(await page.eval('innerWidth')) || 0
        if (pr2 !== 'none' && vw2 > 0 && JSON.parse(pr2).x >= vw2 - 20) {
          logLine('DRAWER-OFFSCREEN x=' + JSON.parse(pr2).x + ' at=click')
          throw new Error('素材弹窗在视口外，需重开标签后重试')
        }
        logLine('OUT-OF-VIEW ' + c.id + ' ' + ((p && p.err) || 'nopos')); continue
      }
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
  // 点完按真实选中态复核（2026-12-09）：点过但没勾上的算失败，不能静默跳过
  try {
    const m = JSON.parse(await page.eval(SELMAP, 20000))
    for (const c of cands) {
      const s = m[String(c.id)]
      const i = failed.indexOf(c.id)
      if (s === 1) { if (i >= 0) failed.splice(i, 1) } else if (s === 0 && i < 0) failed.push(c.id)
    }
    const nowCnt = await page.eval(COUNTER, 15000)
    if (nowCnt >= 0) cnt = nowCnt
  } catch (e) { logLine('SELMAP-ERR ' + String(e.message).slice(0, 60)) }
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
    // 定点补（--acct）只读部分抖音号：与旧库合并，未读的号原样保留，避免整库被截断（2026-12-09 实测踩坑）
    if (ACCT.size && prev && Array.isArray(prev.awemes)) {
      const fresh = new Set(lib.awemes.map((a) => a.name))
      lib.awemes = prev.awemes.filter((a) => !fresh.has(a.name)).concat(lib.awemes)
    }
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
async function scanPlan(plan, onlyAccts) {
  const t0 = Date.now()
  const nowS = nowSecF()
  const over = (where) => { if (Date.now() - t0 > PLAN_MS) throw new Error('单条计划超时 ' + Math.round((Date.now() - t0) / 1000) + 's @' + where) }
  await ensureListReady()
  await searchPlanId(plan.id)
  let pname = plan.name
  try {
    const nm0 = await page.eval("(() => { const P = " + JSON.stringify(plan.id) + "; const tr = [...document.querySelectorAll('tbody tr')].find(r => (r.innerText||'').indexOf(P) >= 0); if (!tr) return ''; return ((tr.innerText||'').split(String.fromCharCode(10)).map(s => s.trim()).filter(Boolean)[0] || '') })()", 15000)
    if (nm0 && nm0.length > 1 && nm0.indexOf(plan.id) < 0) pname = nm0
  } catch (e) {}
  await openDrawer(plan.id)
  const names = await accountTabs()
  const want = (onlyAccts && onlyAccts.length) ? new Set(onlyAccts) : ACCT
  const useNames = want.size ? names.filter((n) => want.has(n)) : names
  if (onlyAccts && onlyAccts.length) logLine('ACCT-FILTER-PARTIAL want=' + onlyAccts.join('|') + ' found=' + useNames.length + '/' + names.length)
  if (ACCT.size) logLine("ACCT-FILTER want=" + [...ACCT].join("|") + " found=" + useNames.length + "/" + names.length)
  if (ACCT.size && !useNames.length) logLine("ACCT-MISS " + [...ACCT].join("|") + " 不在该计划的抖音号列表里")
  const rec = { planId: plan.id, planName: pname, accounts: [], cand: [], stale: 0, clicked: 0, failed: 0, accFail: {} }
  const lib = { planId: plan.id, planName: pname, aavid: aavid, syncedAt: new Date().toISOString(), source: 'material-popup', awemes: [] }
  let selTab = null, bestAdd = 0
  let prevSig = ''
  const selFix = []
  for (const n of useNames) {
    const tk = await tabClick(n)
    if (tk !== 'ok') { logLine('TAB-FAIL ' + n + ' ' + tk); rec.tabFail = (rec.tabFail || 0) + 1; continue }
    await resetScroll()
    const w = await waitCards(WAIT_MS)
    let cards = w.cards
    if (w.empty) logLine('ACCT-EMPTY ' + n + ' ' + w.ms + 'ms')
    if (w.slow) { logLine('ACCT-SLOW ' + n + ' ' + w.ms + 'ms fallback'); cards = await readAllCards(prevSig) }
    prevSig = sigOf(cards)
    over('cards ' + n)
    const clsOf = (c) => clsOfCard(c)
    const blkCnt = cards.filter((c) => c.sel !== 1 && clsOf(c) === "blk").length
    logLine("ACCT-READ " + n + " cards=" + cards.length + " recent10=" + cards.filter((c) => c.ct > 0 && nowS - c.ct <= 10 * 86400).length + " wl=" + cards.filter((c) => clsOf(c) === "wl").length + " blk=" + blkCnt)
    const recent = (c) => c.ct > 0 && nowS - c.ct <= WIN
    let cand = cards.filter((c) => isCand(c, { nowS, win: WIN, cls: clsOf(c) }))
    let fbN = 0
    if (!cand.length && !cards.some((c) => c.sel === 1)) {
      cand = pickFallback(cards, { top: FALLBACK_TOP, clsOf })
      fbN = cand.length
      if (fbN) logLine("FALLBACK " + n + " picked=" + fbN)
    }
    const stale = cards.filter((c) => c.sel !== 1 && clsOf(c) !== "blk" && !recent(c) && clsOf(c) !== "wl").length
    rec.blk = (rec.blk || 0) + blkCnt
    rec.fb = (rec.fb || 0) + fbN
    rec.accounts.push({ name: n, cards: cards.length, sel: cards.filter((c) => c.sel === 1).length, cand: cand.length, candWl: cand.filter((c) => clsOf(c) === "wl").length, blk: blkCnt, fb: fbN })
    // 1.1.18 修复：1.1.16 行级替换误删了下面两行，导致素材库被写空
    lib.awemes.push({ name: n, cards: cards.map((c) => ({ vid: String(c.id), uid: String(c.uid || ''), title: String(c.title || ''), ct: Number(c.ct) || 0, sel: c.sel === 1 ? 1 : 0 })) })
    rec.stale += stale
    // 1.1.40：本批累计点到 SUBMIT_AT(195) 张就停手，走原有提交流程（超 200 张平台不保存）
    if (mode === 'apply' && cand.length) {
      const room = SUBMIT_AT - rec.clicked
      if (room <= 0) { logLine('BATCH-CAP ' + n + ' 已满 submit-at=' + SUBMIT_AT + ' clicked=' + rec.clicked); rec.capHit = 1; break }
      if (cand.length > room) { logLine('BATCH-CAP ' + n + ' cand=' + cand.length + ' -> ' + room + ' (submit-at=' + SUBMIT_AT + ')'); cand = cand.slice(0, room); rec.capHit = 1 }
    }
    if (cand.length) {
      for (const c of cand) rec.cand.push({ aweme: n, id: c.id, title: c.title, ct: c.ct })
      if (mode === 'apply') {
        await resetScroll()
        const baseCnt = rec.selAfter || 0
        const r = await clickCandidates(cand)
        rec.clicked += r.clicked
        rec.failed += r.failed.length
        rec.selAfter = r.counter
        for (const c of cand) if (r.failed.indexOf(c.id) < 0) csv({ planId: plan.id, planName: pname, aweme: n, title: c.title, publishTime: fmt(c.ct) })
        const addCnt = Math.max(0, (r.counter > 0 ? r.counter : 0) - (baseCnt > 0 ? baseCnt : 0))
        logLine('ACCT-SEL ' + n + ' clicked=' + r.clicked + ' counter=' + r.counter + ' added=' + addCnt + ' failed=' + r.failed.length)
        if (r.failed.length) rec.accFail[n] = r.failed.length
        // 1.1.37：切到「本计划新增勾选最多」的抖音号标签，再点确定（原来取第一个勾上的号）
        if (addCnt > bestAdd) { bestAdd = addCnt; selTab = n }
        selFix.push({ name: n, ids: cand.filter((c) => r.failed.indexOf(c.id) < 0).map((c) => String(c.id)) })
      }
    }
  }
  if (mode === "apply" && rec.selAfter > 0) {
    for (const f of selFix) {
      const ent = lib.awemes.find((a) => a.name === f.name)
      if (!ent) continue
      for (const c of ent.cards) if (f.ids.indexOf(c.vid) >= 0) c.sel = 1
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
    const iw = Number(await page.eval('innerWidth')) || 0
    const ih = Number(await page.eval('innerHeight')) || 0
    const inView = (o) => !!o && typeof o.x === 'number' && typeof o.y === 'number' && o.x > 0 && o.y > 0 && o.x < iw && o.y < ih
    if (!inView(pick)) {
      logLine('SUBMIT-OUT-OF-VIEW ' + pick.x + ',' + pick.y + ' vp=' + iw + 'x' + ih)
      await resetScroll(); await drawerSettled(8000)
      let p2 = null
      for (let i = 0; i < 10; i++) {
        try {
          const cs = JSON.parse(await page.eval(SUBMIT_CANDS, 20000))
          p2 = cs.find((c) => c.inPopup && !c.dis && inView(c)) || cs.find((c) => !c.dis && inView(c)) || null
        } catch (e) { p2 = null }
        if (p2) break
        await sleep(350)
      }
      if (!p2) throw new Error('确定按钮在视口外（' + pick.x + ',' + pick.y + '）')
      pick = p2
    }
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

// 1.1.62：这条计划本轮是否「真补完」；没补完返回原因数组
function partialReason(r) {
  const why = []
  if (r.capHit) why.push('cap')
  if (r.failed > 0) why.push('failed')
  if (r.tabFail) why.push('tab')
  if (!r.capHit && r.cand.length && r.clicked < r.cand.length) why.push('short')
  if (r.cand.length && !(r.selAfter > 0)) why.push('noselect')
  return why
}

// 1.1.62：本轮末尾定向重补（最多 2 遍；一遍一张都没补上就停，不空转）
async function retryPartials(list, done, stateF) {
  let cur = list
  const stuck = []
  for (let pass = 1; pass <= 2 && cur.length; pass++) {
    logLine('RETRY-PASS ' + pass + ' plans=' + cur.length + ' ' + cur.map((x) => x.id).join(','))
    let ready = false
    try { ready = await ensureListReady() } catch (e) { ready = false }
    const next = []
    for (const it of cur) {
      const accts = it.reasons.indexOf('failed') >= 0 ? it.accts : []
      try {
        if (!ready) { try { ready = await ensureListReady() } catch (e) { ready = false } }
        if (!ready) throw new Error('列表页不可用')
        const r = await scanPlan({ id: it.id, name: it.name }, accts)
        const why = partialReason(r)
        if (!why.length) {
          if (done.done.indexOf(it.id) < 0) done.done.push(it.id)
          fs.writeFileSync(stateF, JSON.stringify(done, null, 1))
          logLine('RETRY-OK ' + it.id + ' clicked=' + r.clicked + ' cand=' + r.cand.length)
        } else if (r.clicked > 0) {
          next.push({ id: it.id, name: r.planName || it.name, reasons: why, accts: Object.keys(r.accFail || {}), remain: Math.max(0, r.cand.length - r.clicked) })
          logLine('RETRY-PARTIAL ' + it.id + ' reasons=' + why.join('+') + ' clicked=' + r.clicked)
        } else {
          stuck.push({ id: it.id, name: r.planName || it.name, reasons: why, accts: Object.keys(r.accFail || {}), remain: Math.max(0, r.cand.length - r.clicked) })
          logLine('RETRY-STUCK ' + it.id + ' reasons=' + why.join('+') + '（这一遍一张没补上，不再空转）')
        }
      } catch (e) {
        logLine('RETRY-ERR ' + it.id + ' ' + String(e.message).slice(0, 120))
        next.push(it)
      }
    }
    cur = next
  }
  return cur.concat(stuck)
}

async function main() {
  if (mode !== 'scan' && mode !== 'apply' && mode !== 'enum') { logLine('用法: node newmat.mjs scan|apply <aavid> [--days=30] [--max=N] [--plan=ID]'); process.exit(2) }
  if (!aavid) { logLine('缺 aavid'); process.exit(2) }
  logLine('START mode=' + mode + ' aavid=' + aavid + ' days=' + DAYS + ' max=' + MAX + ' submitAt=' + SUBMIT_AT + (ONE ? ' plan=' + ONE : ''))
  const stateF = path.join(OUT, 'state-' + aavid + '.json')
  const done = (fs.existsSync(stateF) && !FORCE) ? JSON.parse(fs.readFileSync(stateF, 'utf8')) : { done: [] }
  if (!done.done) done.done = []
  let plans = []
  if (ONE) plans = [{ id: ONE, name: '(--plan 指定)' }]
  else if (done.queue && done.queue.length && !FORCE && mode !== 'enum') {  // 1.1.53b：enum 必须实时枚举，不许复用旧 queue
    plans = done.queue.map((x) => (typeof x === 'string' ? { id: x, name: '(--queue)' } : x))
    logLine('RESUME queue=' + plans.length + ' done=' + done.done.length)
  } else {
    await openList()
    let filterOk = false
    try { await filterRunning(); filterOk = true; logLine('FILTER-ONCE ok') } catch (e) { logLine('FILTER-ONCE fail ' + String(e.message).slice(0, 60)) }
    plans = await enumerate()
    plans = plans.filter((p) => p.run !== false)
    let total = await pageTotal()
    // 1.1.67（用户 2026-12-18）：筛选框点不中也不放弃——枚举全部页 + 本地按行内「投放中」过滤；
    // 这种模式读到的是全部状态，条数不能和「共 N 条记录」比
    let localFilter = !filterOk
    if (localFilter) logLine('FILTER-LOCAL 状态筛选没切成功 → 枚举全部页 + 本地按行内「投放中」过滤 plans=' + plans.length + ' total=' + total)
    logLine('PLANS-RUNNING ' + plans.length + ' total=' + total)
    // 1.1.53（用户 2026-12-16 定：没成功就关标签重载重读；还不行用上次成功的数据库）
    // 1.1.55（用户 2026-12-17 选 1-A：最多重读 1 次）
    // 没成功 = 读到 0 条，或状态筛选没切到「投放中」且本地过滤也没兜住（那种只读到第 1 页 10 条）
    const badNow = () => plans.length === 0 || (total > 0 && plans.length < total && !localFilter)
    if (mode === 'enum' && badNow()) {
      for (let att = 1; att <= 1 && badNow(); att++) {
        logLine('LIVE-ENUM-BAD 读到 ' + plans.length + '/total=' + total + ' filter=' + (filterOk ? 'ok' : 'fail') + '，第 ' + att + ' 次重载重读')
        try { await page.shot('qc/enum-empty-' + Date.now() + '.png') } catch (e) {}
        try { await page.eval('location.reload()', 8000) } catch (e) {}
        await sleep(6000)
        try { await openList() } catch (e) { logLine('ENUM-REOPEN-FAIL ' + String(e.message).slice(0, 60)) }
        filterOk = false
        try { await filterRunning(); filterOk = true } catch (e) {}
        try { plans = (await enumerate()).filter((p) => p.run !== false) } catch (e) { plans = [] }
        total = await pageTotal()
        if (!filterOk) localFilter = true
        logLine('PLANS-RUNNING ' + plans.length + ' total=' + total + ' (retry ' + att + ') localFilter=' + (localFilter ? 1 : 0))
      }
    }
    const enumOk = mode !== 'enum' || !badNow()
    if (mode === 'enum' && !enumOk) {
      // 重读 1 次还读不出：用上一次成功枚举的 plans-live（计划没那么频繁增删），不写新文件、不动 live 标记
      try {
        const dir = path.join(W, 'align')
        const ls = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^plans-live-.*\.json$/.test(x)).sort().reverse() : []
        let used = ''
        for (const x of ls) {
          try {
            const jj = JSON.parse(fs.readFileSync(path.join(dir, x), 'utf8'))
            const rr = jj.rows || []
            if (rr.length) { plans = rr.map((r) => ({ id: r.id, name: r.name || '', t: r.text || '' })); used = x; break }
          } catch (e) {}
        }
        logLine(used ? 'LIVE-ENUM-FALLBACK 用上次成功的 ' + used + ' plans=' + plans.length : 'LIVE-ENUM-FALLBACK 无可用历史文件 plans=' + plans.length)
        logLine('LIVE-SNAPSHOT ' + (used ? path.join(dir, used) : ''))
      } catch (e) { logLine('LIVE-ENUM-FALLBACK-FAIL ' + String(e.message).slice(0, 60)) }
    }
    done.queue = plans
    try { fs.writeFileSync(stateF, JSON.stringify(done, null, 1)) } catch (e) {}
    if (enumOk) {
    try {
      const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      const lf = path.join(W, 'align', 'plans-live-' + ts + '.json')
      fs.mkdirSync(path.dirname(lf), { recursive: true })
      fs.writeFileSync(lf, JSON.stringify({ aavid, ts: new Date().toISOString(), rows: plans.map((p) => ({ id: p.id, name: p.name, status: '投放中', text: p.t || '' })) }, null, 1))
      logLine('LIVE-ENUM plans=' + plans.length + ' file=' + lf)
      logLine('LIVE-SNAPSHOT ' + lf)
      // 1.1.52：把计划级 live 标记写进素材库（判定只认 live=true；枚举是唯一可信来源）
      try {
        const matDir = path.join(W, 'align', 'matlib')
        const ids = new Set(plans.map((p) => String(p.id)))
        const tsIso = new Date().toISOString()
        let nOn = 0, nOff = 0
        if (fs.existsSync(matDir)) {
          for (const f of fs.readdirSync(matDir)) {
            if (!/^plan-.*\.json$/.test(f)) continue
            const pf = path.join(matDir, f)
            try {
              const j = JSON.parse(fs.readFileSync(pf, 'utf8'))
              const pid = String(j.planId || f.replace(/^plan-/, '').replace(/\.json$/, ''))
              j.live = ids.has(pid)
              j.liveCheckedAt = tsIso
              fs.writeFileSync(pf, JSON.stringify(j, null, 1))
              if (j.live) nOn++; else nOff++
            } catch (e) {}
          }
        }
        logLine('LIVE-FLAGS live=' + nOn + ' off=' + nOff)
      } catch (e) { logLine('LIVE-FLAGS-FAIL ' + String(e.message).slice(0, 60)) }
    } catch (e) { logLine('LIVE-ENUM-FAIL ' + String(e.message).slice(0, 80)) }
    }
  }
  logLine('PLANS ' + plans.length)
  if (mode === 'enum') { logLine('ENUM-DONE plans=' + plans.length); process.exit(0) }
  if (plans.length && !(await ensureListReady())) throw new Error('列表页不可用')
  let ok = 0; const errs = []
  const partials = []
  for (const p of plans) {
    // 1.1.62（用户 2026-12-18）：点名 --plan 时断点不拦；断点只记「真补完」
    if (!ONE && done.done.indexOf(p.id) >= 0) { logLine('SKIP ' + p.id); continue }
    if (SKIP.has(String(p.id))) { logLine('SKIP-FILE ' + p.id); continue }
    try {
      const r = await scanPlan(p)
      ok++
      if (mode === 'apply') {
        const why = partialReason(r)
        if (!why.length) {
          if (done.done.indexOf(p.id) < 0) done.done.push(p.id)
          fs.writeFileSync(stateF, JSON.stringify(done, null, 1))
        } else {
          partials.push({ id: p.id, name: r.planName || p.name, reasons: why, accts: Object.keys(r.accFail || {}), remain: Math.max(0, r.cand.length - r.clicked) })
          logLine('PARTIAL ' + p.id + ' reasons=' + why.join('+') + ' cand=' + r.cand.length + ' clicked=' + r.clicked + ' failed=' + r.failed + (r.capHit ? ' capHit=1' : ''))
        }
      }
      logLine('PLAN ' + p.id + ' accounts=' + r.accounts.length + ' cand=' + r.cand.length + ' clicked=' + r.clicked + ' failed=' + r.failed + ' stale=' + r.stale + ' wl=' + r.cand.filter(isWL).length + ' blk=' + (r.blk || 0) + ' fb=' + (r.fb || 0) + ' ' + (r.ms / 1000).toFixed(1) + 's ' + JSON.stringify(r.accounts.map((a) => a.name + ':' + a.cand)))
      if (r.capHit) logLine('BATCH-REMAIN ' + p.id + ' 本批已到 submit-at=' + SUBMIT_AT + '，如需继续再跑一遍')
    } catch (e) {
      const msg = String(e.message).slice(0, 160)
      errs.push({ id: p.id, err: msg })
      logLine('PLAN-ERR ' + p.id + ' ' + msg)
      try { await clickExact('取消'); await closeDrawer() } catch (e2) {}
    }
  }
  logLine('DONE ok=' + ok + ' err=' + errs.length + ' partial=' + partials.length + ' records=' + CSVF)
  if (errs.length) logLine('ERRS ' + JSON.stringify(errs))
  // 1.1.62（用户 2026-12-18）：没补完的计划在本轮末尾定向重补，最多 2 遍，只跑没补完的；不自动再跑全量
  let need = partials
  if (mode === 'apply' && partials.length) need = await retryPartials(partials, done, stateF)
  if (mode === 'apply' && need.length) {
    for (const it of need) logLine('PARTIAL-NEED ' + it.id + ' ' + (it.name || '') + ' accts=' + (it.accts.length ? it.accts.join(',') : '(全部)') + ' reasons=' + it.reasons.join('+') + ' remain=' + it.remain)
    try {
      const pf = path.join(OUT, 'partial-' + aavid + '.json')
      fs.writeFileSync(pf, JSON.stringify({ aavid, ts: new Date().toISOString(), plans: need }, null, 1))
      logLine('PARTIAL-FILE ' + pf)
    } catch (e) {}
  }
  logLine('ROUND-DONE ok=' + ok + ' err=' + errs.length + ' 重补补上=' + (partials.length - need.length) + ' 未补完=' + need.length + '（未补完的等指令定点补，不再自动跑全量）')
  process.exit(0)
}
await main()
