// matcards.mjs —— 素材弹窗「读卡」的唯一实现（2026-12-11 1.1.25 统一）
// 三处素材添加共用：复制计划（copy.mjs -> pick-all.mjs）、补素材（newmat.mjs）、定点补（align-add.mjs -> newmat）。
// 只统一「读」：读卡属性、等卡、空号判空、按需补读。点击/提交仍在各自调用方（真鼠标 + 真实态校验，风险区不动）。
// 事实依据（2026-12-11 实测）：卡片一次性全渲染，30 张卡的号也是 0→30 一步到位，滚到底新增 0 张；
// 空号 1.2–1.7 秒出现「暂无可选视频」文案，非空号不会闪该文案。
export const CARD = '.main-vmok-plugin-create-material-list-card-item'
const SEL_FN = 'const SEL=/selected|checked/i,UN=/(un|dis)selected|unchecked|not-selected/i;const f=(c)=>{const k=String(c.className||"");if(SEL.test(k)&&!UN.test(k))return 1;const cb=c.querySelector("input[type=checkbox],input[type=radio]");if(cb)return cb.checked?1:0;const ac=c.getAttribute("aria-checked");if(ac==="true")return 1;if(ac==="false")return 0;for(const d of c.querySelectorAll("*")){const kk=String(d.className||"");if(SEL.test(kk)&&!UN.test(kk))return 1}return -1};'
// 全部可读卡：id / 标题 / 发布时间(unix 秒) / 抖音号 uid / 当前选中态(1/0/-1)
export const CARDS_JS = '(()=>{' + SEL_FN + 'const CARD="' + CARD + '";const out=[],seen=new Set();for(const c of document.querySelectorAll(CARD)){const w=c.querySelector("[itemid]")||c;const id=w.getAttribute("itemid");if(!id||seen.has(id))continue;const r=c.getBoundingClientRect();if(r.width<10||r.height<10)continue;seen.add(id);const s=f(c);out.push({id:id,title:String(w.getAttribute("title")||""),ct:Number(w.getAttribute("createtime")||0)||0,uid:String(w.getAttribute("authoruid")||""),sel:s})}return JSON.stringify(out)})()'
export const POLL_JS = '(()=>{const CARD="' + CARD + '";let n=0;for(const c of document.querySelectorAll(CARD)){const r=c.getBoundingClientRect();if(r.width>10&&r.height>10)n++}const t=document.body.innerText||"";return JSON.stringify({n:n,empty:t.indexOf("暂无可选视频")>=0})})()'
export const SCROLL_STEP = '(()=>{const roots=[...document.querySelectorAll("[class*=create-material]")];const els=new Set();for(const r of roots){let a=r;for(let i=0;i<8&&a;i++,a=a.parentElement)els.add(a)}let n=0;for(const el of els){if(el===document.body||el===document.documentElement)continue;const rc=el.getBoundingClientRect();if(!rc||rc.width<10)continue;const s=getComputedStyle(el);if((s.overflowX==="auto"||s.overflowX==="scroll")&&el.scrollWidth>el.clientWidth+4){el.scrollLeft=Math.min(el.scrollLeft+Math.round(el.clientWidth*0.8),el.scrollWidth-el.clientWidth);n++}if((s.overflowY==="auto"||s.overflowY==="scroll")&&el.scrollHeight>el.clientHeight+4&&el.clientHeight>200){el.scrollTop=Math.min(el.scrollTop+Math.round(el.clientHeight*0.6),el.scrollHeight-el.clientHeight);n++}}return n})()'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const norm = async (ad) => { const a = ad && ad.ev ? ad : { ev: ad.eval.bind(ad) }; return a }
export async function readCards(ad) { const a = await norm(ad); try { return JSON.parse(await a.ev(CARDS_JS)) } catch (e) { return [] } }
// 等这个号的卡出来：有卡立即返回；空号等「暂无可选视频」出现 1.2s 判空；超时回落读一次
export async function waitCards(ad, o) {
  const opt = o || {}
  const maxMs = Number(opt.maxMs || 6000)
  const emptyMs = Number(opt.emptyMs || 1200)
  const settleMs = Number(opt.settleMs == null ? 250 : opt.settleMs)
  const a = await norm(ad)
  const t0 = Date.now()
  let last = { n: 0, empty: false }
  while (Date.now() - t0 < maxMs) {
    let s = null
    try { s = JSON.parse(await a.ev(POLL_JS)) } catch (e) { s = null }
    if (s) {
      last = s
      if (s.n > 0) break
      if (s.empty && Date.now() - t0 >= emptyMs) break
    }
    await sleep(150)
  }
  const ms = Date.now() - t0
  if (last.n === 0) return { cards: [], empty: !!last.empty, ms: ms, slow: !last.empty }
  if (settleMs) await sleep(settleMs)
  let cards = await readCards(a)
  if (!cards.length) { await sleep(300); cards = await readCards(a) }
  return { cards: cards, empty: false, ms: ms, slow: false }
}
// 读卡：快路径（waitCards + 卡多时补读一屏）；slow（超时且无卡）才回落老的滚动循环
export async function collectCards(ad, o) {
  const opt = o || {}
  const maxMs = Number(opt.maxMs || 45000)
  const more = Number(opt.moreThan == null ? 12 : opt.moreThan)
  const a = await norm(ad)
  const w = await waitCards(a, opt)
  let cards = w.cards.slice()
  const seen = new Set(cards.map((c) => String(c.id)))
  if (w.cards.length && (w.cards.length >= more || opt.alwaysScroll)) {
    for (let k = 0; k < 2; k++) {
      try { await a.ev(SCROLL_STEP) } catch (e) {}
      await sleep(300)
      for (const c of await readCards(a)) if (!seen.has(String(c.id))) { seen.add(String(c.id)); cards.push(c) }
    }
  }
  if (cards.length) return { cards: cards, slow: w.slow, ms: w.ms, empty: false }
  // 老逻辑兜底：400ms 一步滚动，连续两轮没新增才停（只在快路径读不到时走）
  const t0 = Date.now()
  let idle = 0
  while (Date.now() - t0 < maxMs && idle < 2) {
    let arr = []
    try { arr = await readCards(a) } catch (e) { arr = [] }
    let added = 0
    for (const c of arr) if (!seen.has(String(c.id))) { seen.add(String(c.id)); cards.push(c); added++ }
    idle = added ? 0 : idle + 1
    if (!added && idle >= 2) break
    let moved = 0
    try { moved = await a.ev(SCROLL_STEP) } catch (e) { moved = 0 }
    await sleep(400)
    if (!moved && idle >= 2) break
  }
  return { cards: cards, slow: true, ms: Date.now() - t0, empty: !cards.length && !!w.empty }
}
