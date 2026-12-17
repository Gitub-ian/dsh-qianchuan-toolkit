// listtab.mjs —— 乘方列表页「商品自选」守卫（1.1.45，用户 2026-12-16 定）
// 用户原话：「乘方所有的操作，都是在【商品自选】里」「要就改全部一起改了；要确保有效哈」
// 背景：Page.navigate 到 overall-prom 后，SPA 会停在上次的视图（常见「全店托管」），那个视图既没有计划搜索框、
// 也没有「请筛选计划状态」筛选，脚本会读到 0 行还当成功 → 白跑一轮（12-16 16:15 实测 plans=0）。
// 统一做法：
//   1) 已经是商品自选（搜索框在）就直接返回，不动页面；
//   2) 不是就点「计划视图」→「商品自选」：先 JS 点击，再真实鼠标点击，最后重载页面，共 3 轮；
//   3) 每轮都校验：计划搜索框在 +（needStatus 时）计划表格或状态筛选在；3 轮都失败就截图留证并抛错，
//      绝不再静默返回 0 行。
export const PLAN_SEARCH = '[...document.querySelectorAll("input")].find(x => /回车搜索|计划名称|计划ID|计划 ID/.test(x.placeholder||""))'
// 只认「商品自选」里的东西：计划行（带「每日预算」）或「请筛选计划状态」筛选框。
// 不能认「投放中」三个字——全店托管页/导航里也有，会造成假通过（12-16 16:33 实测就是这么假通过的）。
export const PLAN_TABLE = "(() => { const rows = [...document.querySelectorAll('tbody tr')].filter((r) => (r.innerText || '').indexOf('每日预算') >= 0); const T = (s) => (s || '').replace(/[\\s]+/g, ' ').trim(); const chip = [...document.querySelectorAll('*')].some((e) => e.children.length === 0 && T(e.innerText) === '请筛选计划状态'); return rows.length > 0 || chip })()"
// 当前选中的 tab（商品自选 / 全店托管）：只用于日志和兜底判断
export const TAB_ACTIVE = (w) => "(() => { const T = (s) => (s || '').replace(/[\\s\\u00a0]+/g, ' ').trim(); const els = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && T(e.innerText) === " + JSON.stringify(w) + " && e.getBoundingClientRect().width > 0); if (!els.length) return 'missing'; let n = els[els.length - 1]; for (let i = 0; i < 4 && n; i++) { const c = String(n.className || ''); const a = n.getAttribute && n.getAttribute('aria-selected'); if (/active|selected|checked/i.test(c) || a === 'true') return 'active'; n = n.parentElement } return 'inactive' })()"
const LEAF_JS = (w, mode) => "(() => { const T = (s) => (s || '').replace(/[\\s\\u00a0]+/g, ' ').trim(); const w = " + JSON.stringify(w) + "; const els = [...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && T(e.innerText) === w && e.getBoundingClientRect().width > 0); if (!els.length) return 'missing'; const el = els[els.length - 1]; if (" + JSON.stringify(mode) + " === 'at') { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }) } el.click(); return 'clicked' })()"

export async function ensureProductList(page, o = {}) {
  const log = o.log || (() => {})
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)))
  const needStatus = o.needStatus !== false
  const shotPath = o.shotPath || ''
  const ready = async (ms) => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      try {
        if (await page.eval('!!(' + PLAN_SEARCH + ')', 12000)) {
          if (!needStatus) return true
          if (await page.eval(PLAN_TABLE, 12000)) return true
        }
      } catch (e) {}
      await sleep(400)
    }
    return false
  }
  const tab0 = await page.eval(TAB_ACTIVE('商品自选'), 12000).catch(() => 'err')
  if (await ready(800)) { log('LISTTAB 已在商品自选 tab=' + tab0); return true }
  log('LISTTAB 当前不在商品自选 tab=' + tab0)
  const leafClick = async (w) => { try { return await page.eval(LEAF_JS(w, 'click'), 12000) } catch (e) { return 'err' } }
  const leafMouse = async (w) => {
    let at = null
    try { at = await page.eval(LEAF_JS(w, 'at'), 12000) } catch (e) { return 'err' }
    if (!at || at === 'missing') return 'missing'
    let p
    try { p = JSON.parse(at) } catch (e) { return 'badat' }
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y })
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 })
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 })
    return 'ok'
  }
  const tries = [
    async () => { await leafClick('计划视图'); await sleep(1200); return await leafClick('商品自选') },
    async () => { await leafMouse('计划视图'); await sleep(1200); return await leafMouse('商品自选') },
    async () => {
      try { await page.send('Page.reload', { ignoreCache: false }) } catch (e) {}
      await sleep(4500)
      await leafClick('计划视图'); await sleep(1500); return await leafMouse('商品自选')
    },
  ]
  for (let i = 0; i < tries.length; i++) {
    let r = 'err'
    try { r = await tries[i]() } catch (e) { r = 'err' }
    const ok = await ready(9000)
    log('LISTTAB 轮' + (i + 1) + ' 点击=' + r + ' 就绪=' + (ok ? 'yes' : 'no'))
    if (ok) return true
  }
  if (shotPath && page.shot) { try { await page.eval('window.scrollTo(0,0)'); await page.shot(shotPath); log('LISTTAB 截图 ' + shotPath) } catch (e) {} }
  let diag = '[]'
  try { diag = await page.eval("JSON.stringify([...document.querySelectorAll('*')].filter((x) => x.children.length === 0 && (x.innerText || '').trim().length > 0 && (x.innerText || '').trim().length < 8 && x.getBoundingClientRect().width > 0).map((x) => (x.innerText || '').trim()).filter((v, i, a) => a.indexOf(v) === i).slice(0, 30))", 12000) } catch (e) {}
  throw new Error('列表不在「商品自选」（3 轮都失败，可见文字=' + String(diag).slice(0, 240) + '）')
}