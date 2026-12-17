// edit-plan.mjs — 编辑在投计划：加抖音号 → 保存 → 核对（v0.1 工作区版）
// 用法: node edit-plan.mjs run <aavid> <planId> --names="A,B,C" [--no-reopen] [--dry]
import { connect, listPages } from './cdpconn.mjs'
import { browserSend } from '../../live-control/scripts/cdp-lib.mjs'
import { ensureProductList } from './listtab.mjs'
const W = process.env.QC_WORKDIR || process.cwd()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const t0 = Date.now()
let LAST = 'init'
const mark = (l, e) => { LAST = l; console.log('[' + ((Date.now() - t0) / 1000).toFixed(1) + 's] ' + l + (e ? ' ' + e : '')) }
setTimeout(() => { console.log('[WATCHDOG] 卡在 ' + LAST); process.exit(9) }, Number(process.env.QC_WATCHDOG || 420000))

const PRELUDE = `(function(){
  const T=(s)=>(s||'').replace(/[\\s\\u00a0]+/g,' ').trim()
  window.__qc = {
    text: () => T(document.body ? document.body.innerText : ''),
    leaves(t, root){ return [...(root||document).querySelectorAll('button,span,div,a,li,label')].filter(e => e.children.length === 0 && T(e.innerText) === t && e.getBoundingClientRect().width > 0) },
    clickText(t, root){ const h = this.leaves(t, root); const el = h[h.length-1]; if (!el) return false; el.click(); return true },
    rowByText(t){ const c = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && T(e.innerText).includes(t) && e.getBoundingClientRect().width > 0); for (const l of c) { const tr = l.closest('tr'); if (tr) return tr } for (const l of c) { const k = l.closest('.oc-card,.ovui-card,[class*=card]'); if (k) return k } return null },
    clickRowLabel(t){ const r = this.rowByText(t); if (!r) return 'norow'; const lab = r.querySelector('label.ovui-checkbox') || r.querySelector('label') || r.querySelector('input[type=checkbox]'); if (!lab) return 'nolabel'; lab.click(); return 'ok' },
    clickInRow(t, label){ const r = this.rowByText(t); if (!r) return 'norow'; const el = [...r.querySelectorAll('button,span,div,a')].filter(e => e.children.length === 0 && T(e.innerText) === label)[0]; if (!el) return 'nolabel'; el.click(); return 'ok' },
    count(txt){ const m = this.text().match(new RegExp(txt)); return m ? m[1] : 'na' }
  }
})()`
const INJECT = PRELUDE
const AWEME_SEARCH = '[...document.querySelectorAll("input")].find(x => (x.placeholder||"").includes("抖音号名称"))'
const PLAN_SEARCH = '[...document.querySelectorAll("input")].find(x => (x.placeholder||"").includes("搜索") && !(x.placeholder||"").includes("抖音号"))'
const waitJs = (cond, ms) => '(async () => { const t0 = performance.now(); while (performance.now() - t0 < ' + ms + ') { try { if (' + cond + ') return true } catch (e) {} await new Promise(r => setTimeout(r, 60)) } return false })()'
const wait = async (page, cond, ms) => await page.eval(waitJs(cond, ms), ms + 10000)
const txtOf = async (page) => String(await page.eval('__qc.text()', 15000))

async function focusAndType(page, inputExpr, text) {
  const ok = await page.eval('(() => { const i = ' + inputExpr + '; if (!i) return false; const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set; s.call(i, ""); i.dispatchEvent(new Event("input", { bubbles: true })); i.focus(); i.select(); return true })()', 15000)
  if (!ok) throw new Error('input-not-found')
  await page.send('Input.insertText', { text: String(text) }, 10000)
}

// P7（2026-12-14 修）：气泡在 shadowRoot(FIREFLY-REACT-CONTENT/shepherd) 里，且常被滚到视口外，
// 旧写法只扫 document 且要求元素在视口内 → 明明有气泡却 0 命中，保存因此点不动。
// 新写法：递归 shadowRoot 找「我知道了/跳过」→ scrollIntoView 居中 → 真实鼠标点 → 复核消失，最多 3 轮。
const P7_FIND = "(() => { const hits = []; const walk = (root) => { for (const el of root.querySelectorAll('*')) { let sr = null; try { sr = el.shadowRoot } catch (e) {} if (sr) walk(sr); if (el.children.length) continue; const t = (el.textContent || '').trim(); if (t !== '我知道了' && t !== '跳过') continue; const rr = el.getBoundingClientRect(); if (rr.width < 10 || rr.height < 8) continue; hits.push(el) } }; walk(document); if (!hits.length) return JSON.stringify({ found: false }); const el = hits[0]; try { el.scrollIntoView({ block: 'center', inline: 'center' }) } catch (e) {} const r = el.getBoundingClientRect(); const inView = r.y >= 0 && r.y + r.height <= innerHeight && r.x >= 0 && r.x + r.width <= innerWidth; return JSON.stringify({ found: true, inView, n: hits.length, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), tag: el.tagName }) })()"
// 1.1.48（用户 2026-12-16）：这个常量此前从未定义（2026-12-14 改动引用漏实现），
// scrollToBottom() 每次都在 JS 侧抛 ReferenceError 被 catch 吞掉 → 页面根本没滚动 → 页底「保存」8 轮 0 命中。
const SCROLL_JS = "(() => { const de0 = document.scrollingElement || document.documentElement; const before = de0 ? de0.scrollTop : 0; const els = []; for (const el of document.querySelectorAll('*')) { const st = getComputedStyle(el); if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 4) els.push(el) } for (const el of els) el.scrollTop = el.scrollHeight; try { window.scrollTo(0, 1e7) } catch (e) {} const de = document.scrollingElement || document.documentElement; if (de) de.scrollTop = de.scrollHeight; return JSON.stringify({ before: before, after: de ? de.scrollTop : -1, max: de ? de.scrollHeight : -1, containers: els.length }) })()"
async function dismissKnown(page) {
  let clicked = 0
  for (let round = 0; round < 3; round++) {
    let info = null
    try { info = JSON.parse(await page.eval(P7_FIND, 12000)) } catch (e) { break }
    mark('p7-probe-' + round, JSON.stringify(info))
    if (!info || !info.found) break
    if (!info.inView) { await page.eval(SCROLL_JS, 12000); await sleep(600); continue }
    try { await page.clickAt(info.x, info.y) } catch (e) { mark('p7-click-err', String(e.message).slice(0, 60)) }
    clicked++
    await sleep(900)
  }
  if (clicked) mark('p7-dismiss', 'clicked=' + clicked)
  return clicked
}
async function scrollToBottom(page) {
  // 1.1.48：滚到「位置不再变化」为止（最多 6 轮），每轮把所有滚动容器压到底
  let last = null
  for (let k = 0; k < 6; k++) {
    let cur = null
    try { cur = JSON.parse(await page.eval(SCROLL_JS, 12000)) } catch (e) { cur = null }
    await sleep(450)
    if (cur && last && cur.after === last.after) { last = cur; break }
    last = cur
  }
  mark('scroll-bottom', JSON.stringify(last))
  return last
}
const listUrl = (aavid) => 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + aavid + '&campaignType=1&uniTab=ad&uniVideoTab=1&overallPromViewTab=plan'
async function openListRaw(aavid) {
  const pages = await listPages()
  if (process.env.QC_NOCLOSE === '1') {
    // 不关任何标签（用户可能正在页面上操作）：能复用就复用，否则新开一个
    const hit = pages.find((p) => p.type === 'page' && /overall-prom|create-ad/.test(String(p.url)) && String(p.url).includes('aavid=' + aavid))
    if (hit) {
      try { await browserSend('Target.activateTarget', { targetId: hit.id }) } catch (e) {}
      const pg = /create-ad/.test(String(hit.url)) ? await connect('create-ad') : await connect('overall-prom')
      // 同一个标签内回列表（绝不新开标签）
      if (!/overall-prom/.test(String(hit.url))) { await pg.send('Page.navigate', { url: listUrl(aavid) }, 30000); await sleep(3500) }
      await pg.eval(INJECT, 15000)
      mark('list-reuse', hit.url.slice(0, 90))
      return pg
    }
    await browserSend('Target.createTarget', { url: listUrl(aavid) })
    await sleep(5000)
    const pg2 = await connect('overall-prom')
    await pg2.eval(INJECT, 15000)
    mark('list-new')
    return pg2
  }
  for (const p of pages) {
    if (p.type !== 'page') continue
    if (!/overall-prom|create-ad/.test(String(p.url))) continue
    try { await browserSend('Target.closeTarget', { targetId: p.id }) } catch (e) {}
  }
  await sleep(800)
  await browserSend('Target.createTarget', { url: listUrl(aavid) })
  await sleep(5000)
  const page = await connect('overall-prom')
  await page.eval(INJECT, 15000)
  mark('list-open')
  return page
}
// 1.1.45：加号/保存前先确认列表在「商品自选」（同 listtab，失败截图抛错）
async function openList(aavid) {
  const p = await openListRaw(aavid)
  await ensureProductList(p, { log: mark, sleep, needStatus: false, shotPath: W + '/qc/listtab-editplan.png' })
  return p
}

async function searchPlan(page, pid) {
  const ready = await wait(page, '!!' + PLAN_SEARCH, 25000)
  if (!ready) throw new Error('列表搜索框未出现')
  for (let i = 0; i < 2; i++) {
    await focusAndType(page, PLAN_SEARCH, pid)
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, 8000)
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, 8000)
    const ok = await wait(page, '(() => { const rows=[...document.querySelectorAll("tbody tr")].filter(r => (r.innerText||"").includes(' + JSON.stringify(pid) + ')); return rows.length === 1 })()', 20000)
    mark('search-' + (i + 1), ok ? 'ok' : 'miss')
    if (ok) return true
  }
  return false
}

async function openEdit(page, pid) {
  const r = await page.eval('__qc.clickInRow(' + JSON.stringify(pid) + ', "编辑")', 15000)
  mark('click-edit', String(r))
  if (r !== 'ok') throw new Error('编辑入口: ' + r)
  const ok = await wait(page, '/create-ad/.test(location.href)', 30000)
  mark('edit-url', ok ? 'ok' : 'timeout')
  if (!ok) throw new Error('编辑页未打开')
  await page.eval(INJECT, 15000)
  const ready = await wait(page, '/管理抖音号/.test(__qc.text())', 45000)
  mark('edit-ready', ready ? 'ok' : 'timeout')
  if (!ready) throw new Error('编辑页未加载出「管理抖音号」')
  await dismissKnown(page)
}

async function addAccounts(page, names, dry) {
  const before = await page.eval('(() => { const t = __qc.text(); const m = t.match(/([0-9]+) ?个抖音号/); return m ? m[1] : "na" })()', 15000)
  mark('acct-before', String(before))
  const opened = await page.eval('__qc.clickText("管理抖音号")', 15000)
  mark('drawer-click', String(opened))
  const ready = await wait(page, '!!' + AWEME_SEARCH, 25000)
  mark('drawer-ready', ready ? 'ok' : 'timeout')
  if (!ready) throw new Error('抖音号抽屉未出现')
  let prev = Number(await page.eval('(() => { const t = __qc.text(); const m = t.match(/当前商品已选[^0-9]*([0-9]+)/); return m ? m[1] : "na" })()', 12000)) || 0
  mark('drawer-init', String(prev))
  const gaps = []
  for (const nm of names) {
    await focusAndType(page, AWEME_SEARCH, nm)
    const hit = await wait(page, '(() => { const r = __qc.rowByText(' + JSON.stringify(nm) + '); return !!r && /ID/.test(__qc.text()) })()', 8000)
    if (!hit) { mark('acct-miss', nm); gaps.push(nm); continue }
    const c = await page.eval('__qc.clickRowLabel(' + JSON.stringify(nm) + ')', 15000)
    await sleep(600)
    let cur = Number(await page.eval('(() => { const t = __qc.text(); const m = t.match(/当前商品已选[^0-9]*([0-9]+)/); return m ? m[1] : "na" })()', 12000)) || 0
    if (cur <= prev) { mark('acct-retry', nm + ' cur=' + cur + ' prev=' + prev); await page.eval('__qc.clickRowLabel(' + JSON.stringify(nm) + ')', 15000); await sleep(900); cur = Number(await page.eval('(() => { const t = __qc.text(); const m = t.match(/当前商品已选[^0-9]*([0-9]+)/); return m ? m[1] : "na" })()', 12000)) || 0 }
    if (cur > prev) prev = cur
    else { mark('acct-noadd', nm + ' cur=' + cur); gaps.push(nm) }
    mark('acct-' + nm, 'click=' + String(c) + ' picked=' + String(cur) + (cur > 0 ? '' : ''))
  }
  const picked = await page.eval('(() => { const t = __qc.text(); const m = t.match(/当前商品已选[^0-9]*([0-9]+)/); return m ? m[1] : "na" })()', 15000)
  mark('acct-picked', String(picked) + ' / before ' + String(before))
  if (dry) { mark('dry', 'stop before 确定'); return { before, picked, gaps, applied: false } }
  await page.eval('__qc.clickText("确定")', 15000)
  await sleep(2500)
  const after = await page.eval('(() => { const t = __qc.text(); const m = t.match(/([0-9]+) ?个抖音号/); return m ? m[1] : "na" })()', 15000)
  const drawerGone = await page.eval('(document.body.innerText.indexOf("为商品添加抖音号") < 0)', 12000)
  mark('acct-applied', 'after=' + String(after) + ' drawerClosed=' + String(drawerGone))
  return { before, picked, after, gaps, applied: drawerGone === true }
}

// 1.1.51（用户 2026-12-16）点保存后页面立即跳转时 wait() 会抛 `Inspected target navigated or closed`，
// 这恰恰说明保存生效了，必须当成功，不能让异常冒到 main 变 ERR save-click / rc=1
function navSafe(pr) { return pr.catch((e) => /navigated or closed|Target closed|Cannot find context/i.test(String((e && e.message) || e))) }

async function savePlan(page) {
  // 保存按钮在页面最底部（2026-12-14：滚动容器是 HTML，window.scrollTo 无效，改用 scrollToBottom）
  await scrollToBottom(page)
  await dismissKnown(page)
  await scrollToBottom(page)
  // 2026-12-14：抽屉刚关时按钮可能还没渲染出来 → 轮询等「保存」进入视口（最多 8 轮）
  let cands = []
  for (let k = 0; k < 8; k++) {
    await scrollToBottom(page)
    await sleep(700)
    cands = await page.eval('(() => { const out=[]; for (const el of document.querySelectorAll("span,button,div")) { const t=(el.textContent||"").trim(); if (t !== "保存") continue; const r=el.getBoundingClientRect(); if (r.width<10||r.height<8) continue; if (r.y<0||r.y+r.height>innerHeight) continue; out.push({x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), w:Math.round(r.width)}) } return out })()', 12000)
    if (cands && cands.length) break
    mark('save-wait-' + k, 'no-button')
  }
  mark('save-cands', JSON.stringify(cands))
  if (!cands || !cands.length) {
    // 1.1.48 兜底：全页找「保存」→ scrollIntoView → 重新取视口内坐标
    const fb = await page.eval('(() => { const ls = [...document.querySelectorAll("span,button,div")].filter(e => (e.textContent || "").trim() === "保存" && e.getBoundingClientRect().width >= 10); if (!ls.length) return "none"; const el = ls[ls.length - 1]; try { el.scrollIntoView({ block: "center" }) } catch (e) {} return "found" })()', 12000).catch(() => 'none')
    mark('save-fallback', String(fb))
    if (fb === 'found') {
      await sleep(800)
      cands = await page.eval('(() => { const out=[]; for (const el of document.querySelectorAll("span,button,div")) { const t=(el.textContent||"").trim(); if (t !== "保存") continue; const r=el.getBoundingClientRect(); if (r.width<10||r.height<8) continue; if (r.y<0||r.y+r.height>innerHeight) continue; out.push({x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), w:Math.round(r.width)}) } return out })()', 12000)
      mark('save-cands2', JSON.stringify(cands))
    }
  }
  if (!cands || !cands.length) {
    await page.shot('qc/save-nobtn.png')
    const sample = await page.eval('document.body.innerText.slice(-200)', 10000).catch(() => '')
    mark('save-nobtn-text', String(sample).replace(/\n+/g, ' | ').slice(0, 120))
  }
  const b = (cands || []).sort((a, c) => c.w - a.w)[0]
  let used = ''
  let navErr = ''
  if (b) { try { await page.clickAt(b.x, b.y); used = '保存@' + b.x + ',' + b.y; mark('save-click', used) } catch (e) { navErr = String((e && e.message) || e); used = '保存@' + b.x + ',' + b.y; mark('save-nav', navErr + ' → 视为已保存') } }
  if (!used) throw new Error('找不到保存按钮')
  if (navErr) { mark('save-done', used + ' ok=true(nav)'); try { await connect('overall-prom') } catch (e) {} ; return { used, ok: true, nav: true } }
  await sleep(1200)
  // 判据改事实：点击后页面跳转/关闭即视为保存成功，不再等 toast
  // 1.1.47：判据只认「真的回到列表页」；toast 文案只当日志（未跳转时也可能命中，2026-12-16 实测）
  const onList = "/overall-prom/.test(location.href) && !/create-ad/.test(location.href)"
  const gone = await navSafe(wait(page, onList, 12000))
  if (gone) { mark('save-done', used + ' ok=true(nav)'); return { used, ok: true, nav: true } }
  // P8：点「保存」后弹确认框 → 点「确定」（用户 2026-12-11 拍板）
  for (let i = 0; i < 2; i++) {
    const dlg = await wait(page, '/确认发布|确定要发布|确认保存|是否保存|保存修改|确定要保存|保存本次/.test(__qc.text())', 6000)
    if (!dlg) break
    const c = await page.eval('__qc.clickText("确认发布") || __qc.clickText("确认保存") || __qc.clickText("确定")', 12000)
    mark('save-dialog', 'confirm=' + String(c))
    await sleep(2500)
  }
  let back = await navSafe(wait(page, onList, 30000))
  if (!back) {
    const toast = await page.eval('/创建成功|提交成功|发布成功|保存成功/.test(__qc.text())', 10000).catch(() => false)
    mark('save-toast-only', 'toast=' + String(toast) + ' 仍在编辑页 → 再等 15s')
    back = await navSafe(wait(page, onList, 15000))
  }
  if (!back) {
    try { await page.shot('qc/save-notback.png') } catch (e) {}
    const t = await page.eval('document.body.innerText.slice(0,120)', 10000).catch(() => '')
    mark('save-notback-text', String(t).replace(/\n+/g, ' | ').slice(0, 100))
    throw new Error('保存后页面没回到列表（仍在编辑页），已停止，避免把计划ID填进计划名称')
  }
  mark('save-done', used + ' ok=' + String(back))
  return { used, ok: back === true }
}

async function main() {
  const argv = process.argv.slice(2)
  const cmd = argv[0]
  const flags = {}
  for (const a of argv) { const m = /^--([^=]+)=(.*)$/.exec(a); if (m) flags[m[1]] = m[2]; else if (/^--[^=]+$/.test(a)) flags[a.slice(2)] = true }
  if (cmd !== 'run' && cmd !== 'attach' && cmd !== 'save') { console.log('usage: run|attach|save <aavid> <planId> --names=A,B [--dry]'); return }
  const aavid = argv[1], pid = argv[2]
  const names = String(flags.names || '').split(',').map((s) => s.trim()).filter(Boolean)
  const dry = flags.dry === true
  mark('start', aavid + ' ' + pid + ' names=' + names.join('|'))
  if (cmd === 'save') {
    // 只保存当前已打开的编辑页：先清 P7 气泡再点保存（2026-12-14 用户批准）
    const pageS = await connect('create-ad')
    await pageS.eval(INJECT, 15000)
    mark('save-only', String(await pageS.eval('location.href', 8000)).slice(-40))
    const savedS = await savePlan(pageS)
    console.log('RESULT ' + JSON.stringify({ pid, acct: { applied: true }, saved: savedS }))
    return
  }
  if (cmd === 'attach') {
    // 复用界面上已经打开的编辑页，不导航、不关任何标签
    const page0 = await connect('create-ad')
    await page0.eval(INJECT, 15000)
    const ready = await wait(page0, '/管理抖音号/.test(__qc.text())', 20000)
    mark('attach-ready', String(ready) + ' url=' + String(await page0.eval('location.href', 8000)).slice(-40))
    if (!ready) throw new Error('当前编辑页没看到 管理抖音号')
    const acct0 = await addAccounts(page0, names, dry)
    let saved0 = { ok: false, used: '' }
    if (!dry && acct0.applied) saved0 = await savePlan(page0)
    console.log('RESULT ' + JSON.stringify({ pid, names, acct: acct0, saved: saved0 }))
    return
  }
  const page = await openList(aavid)
  page.watchdog = null
  const found = await searchPlan(page, pid)
  if (!found) throw new Error('计划未搜到: ' + pid)
  await openEdit(page, pid)
  const acct = await addAccounts(page, names, dry)
  let saved = { ok: false, used: '' }
  if (!dry && acct.applied) saved = await savePlan(page)
  console.log('RESULT ' + JSON.stringify({ pid, names, acct, saved }))
}
main().then(() => process.exit(0)).catch((e) => { console.log('ERR ' + LAST + ': ' + String(e.message || e).slice(0, 200)); process.exit(1) })