// pick-all.mjs —— 「添加视频」弹窗里把每个抖音号的主页视频全勾上，一次跑完直接点确定（不二次补选）
import path from 'node:path'
import { pathToFileURL } from 'node:url'
// 用法: node scripts/pick-all.mjs "抖音号名1,抖音号名2,...,抖音号名N"
//   （单号也要带尾逗号："号名,"；不传参时从 out/*.json 读名单）
// 前提: 已进入某计划的 素材 tab，素材类型=视频，且「添加视频」弹窗已打开
// 改自技能资产 dsh-qianchuan-toolkit/assets/plan-copy/scripts/pick-all.mjs（用户 2026-11-20 要求的一次跑完规则）
// 逻辑:
//   1) 切号 JS click（横向列表坐标点不动，只能 JS click）
//   2) 切号后轮询等卡片渲染（最多 8s），不要固定 sleep 后立刻取
//   3) 每张卡片 CDP 真实点击；点完先读「这张卡是否已选中」，只对明确未选中的补点一次——卡片是开关式复选框，二次点已选中的卡等于取消勾选
//      （「已选择 N/200」是全弹窗计数、刷新有延迟，不能当单卡状态用）
//   4) 某号 0 卡片 → 直接按空号跳过，继续下一个号（2026-12-03 用户要求：不再点「过滤不良素材」刷新）
//   5) 全部号点完，一次性点「确定」提交；不再二次进弹窗、不再翻抽屉核对
import fs from 'node:fs'
import { classify, FALLBACK_TOP } from './selrule.mjs'
// 1.1.25：读卡统一走 matcards.mjs（与 newmat/定点补同一实现）
import { waitCards as matWait, collectCards as matCollect } from './matcards.mjs'

// 复制技能固定连 9223 的独立浏览器实例（与 9222 的巡航实例物理隔离，互不抢标签）。
process.env.QC_CDP_PORT = process.env.QC_CDP_PORT || '9223'
const PORT = Number(process.env.QC_CDP_PORT || 9222), BASE = 'http://127.0.0.1:' + PORT
const OUT_DIR = process.env.QC_OUT || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.qianchuan-cruise', 'out')
const CARD = '.main-vmok-plugin-create-material-list-card-item'
const NAV = '.main-vmok-plugin-tabs__nav-list'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function namesFor(adId) {
  if (adId) { const f = path.join(OUT_DIR, adId + '.json'); if (fs.existsSync(f)) { const d = JSON.parse(fs.readFileSync(f, 'utf8')); return d.douyinNames || [] } }
  if (!fs.existsSync(OUT_DIR)) return []
  const files = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.json')).map((f) => path.join(OUT_DIR, f))
  if (!files.length) return []
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
  return JSON.parse(fs.readFileSync(files[0], 'utf8')).douyinNames || []
}

async function j(p) { const r = await fetch(BASE + p); if (!r.ok) throw new Error('http ' + r.status); return r.json() }
async function connect(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')) })
  const c = { ws, seq: 0, p: new Map() }
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data) } catch { return } if (m.id && c.p.has(m.id)) { const q = c.p.get(m.id); c.p.delete(m.id); m.error ? q.rej(new Error(JSON.stringify(m.error))) : q.res(m.result) } }
  return c
}
function send(c, method, params = {}) { const id = ++c.seq; return new Promise((res, rej) => { c.p.set(id, { res, rej }); c.ws.send(JSON.stringify({ id, method, params })) }) }
async function ev(c, expr) { const r = await send(c, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result?.value }
async function click(c, x, y) {
  await send(c, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await send(c, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await send(c, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}
const getSel = `(()=>{const t=document.body.innerText.replace(/[ \\t]+/g,' ');const m=t.match(/已选择\\s*(\\d+)\\/200/);return m?Number(m[1]):-1})()`
const modalOpenJs = '(()=>/已选择\\s*\\d+\\/200/.test(document.body.innerText))()'
const okState = `(()=>{const bs=[...document.querySelectorAll('button')].filter(b=>b.innerText.trim()==='确定'&&b.getBoundingClientRect().width>0);if(!bs.length)return null;const b=bs[bs.length-1];const r=b.getBoundingClientRect();const cls=String(b.className||'');const disabled=!!b.disabled||/disabled/.test(cls)||b.getAttribute('aria-disabled')==='true';return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),enabled:!disabled,cls:cls.slice(0,60)}})()`
// 单张卡片是否已选中：1=已选中 0=明确未选中 -1=判断不出（判断不出时不补点，只记账）
const isSel = (id) => `(()=>{const cands=[...document.querySelectorAll('${CARD}')].filter(x=>(x.querySelector('[itemid]')||x).getAttribute('itemid')===${JSON.stringify(id)});const c=cands.find(x=>{const r=x.getBoundingClientRect();return r.width>=10&&r.height>=10})||cands[0];if(!c)return -1;const SEL=/selected|checked/i,UN=/(un|dis)selected|unchecked|not-selected/i;const cls=(e)=>String(e.className||'');if(SEL.test(cls(c))&&!UN.test(cls(c)))return 1;const cb=c.querySelector('input[type=checkbox],input[type=radio]');if(cb)return cb.checked?1:0;const ac=c.getAttribute('aria-checked');if(ac==='true')return 1;if(ac==='false')return 0;for(const d of c.querySelectorAll('*')){const k=cls(d);if(SEL.test(k)&&!UN.test(k))return 1}return -1})()`
async function waitSel(c, id, maxMs) { const t0 = Date.now(); let st = await ev(c, isSel(id)); while (st !== 1 && Date.now() - t0 < maxMs) { await sleep(120); st = await ev(c, isSel(id)) } return st }
const clickTab = (name) => `(()=>{const ls=[...document.querySelectorAll('${NAV}')];for(const list of ls){const t=[...list.children].find(c=>c.innerText&&c.innerText.replace(/\\s+/g,' ').trim().includes(${JSON.stringify(name)}));if(t){t.click();return 'OK'}}return 'NOTAB'})()`
// 只取真能被点到的卡片：弹窗 DOM 里有隐藏同构副本，坐标取自副本会点击落空或点穿页面
// 返回全部去重卡片 id（网格多行、可横向滚动；滚动与命中判定交给 cardPos）
const listCards = `(()=>{const seen=new Set();const out=[];for(const c of document.querySelectorAll('${CARD}')){const w=c.querySelector('[itemid]')||c;const id=w.getAttribute('itemid');if(!id||seen.has(id))continue;const r=c.getBoundingClientRect();if(r.width<10||r.height<10)continue;seen.add(id);out.push({id,y:Math.round(r.y),x:Math.round(r.x)})}out.sort((a,b)=>a.y-b.y||a.x-b.x);return out.map(o=>o.id)})()`
const allCards = '(()=>{const out=[];for(const c of document.querySelectorAll("' + CARD + '")){const w=c.querySelector("[itemid]")||c;const id=w.getAttribute("itemid");if(!id)continue;const r=c.getBoundingClientRect();if(r.width<10||r.height<10)continue;const im=c.querySelector("img");const src=im?String(im.src||""):"";const km=src.match(/tos-cn-[^\\/]+\\/([^~?]+)/);out.push([id,String(w.getAttribute("title")||""),km?km[1]:""])}return JSON.stringify(out)})()'
// 卡片的全部可读属性（标题完整文案 / 发布时间 unix 秒 / 抖音号 uid）——白名单模式按标题+近N天勾选
const SELJS = '(()=>{const SEL=/selected|checked/i,UN=/(un|dis)selected|unchecked|not-selected/i;const k=(e)=>String(e.className||"");if(SEL.test(k(c))&&!UN.test(k(c)))return 1;const cb=c.querySelector("input[type=checkbox],input[type=radio]");if(cb)return cb.checked?1:0;const ac=c.getAttribute("aria-checked");if(ac==="true")return 1;if(ac==="false")return 0;for(const d of c.querySelectorAll("*")){const kk=k(d);if(SEL.test(kk)&&!UN.test(kk))return 1}return -1})()'
const cardMeta = '(()=>{const out=[];const seen=new Set();for(const c of document.querySelectorAll("' + CARD + '")){const w=c.querySelector("[itemid]")||c;const id=w.getAttribute("itemid");if(!id||seen.has(id))continue;const r=c.getBoundingClientRect();if(r.width<10||r.height<10)continue;seen.add(id);out.push([id,String(w.getAttribute("title")||""),String(w.getAttribute("createtime")||""),String(w.getAttribute("authoruid")||""),' + SELJS + '])}return JSON.stringify(out)})()'
const fmtCt = (s) => { if (!s) return ''; const d = new Date(s * 1000); const p = (x) => String(x).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) }
const normTitle = (s) => String(s == null ? '' : s).replace(/[\s\u00a0#＃]+/g, '')
const chainInfo = (id) => `(()=>{const c=[...document.querySelectorAll('${CARD}')].map(x=>x).filter(x=>(x.querySelector('[itemid]')||x).getAttribute('itemid')===${JSON.stringify(id)})[0];if(!c)return null;const out=[];let a=c;for(let i=0;i<8&&a&&a!==document.body;i++,a=a.parentElement){const s=getComputedStyle(a);const r=a.getBoundingClientRect();out.push({t:a.tagName,c:String(a.className).slice(0,60),ox:s.overflowX,oy:s.overflowY,sl:a.scrollLeft,sw:a.scrollWidth,cw:a.clientWidth,x:Math.round(r.x),w:Math.round(r.width),tr:s.transform.slice(0,30)})}return out})()`
// 面板被渲染到视口右侧外（左边界≥innerWidth）时，强制 fixed 定位到屏幕内，避免点不到卡片
const fixOffscreen = `(()=>{const el=document.querySelector('.main-vmok-plugin-create-material-list');if(!el)return 'nolist';let a=el.offsetParent,tf=null;while(a&&a!==document.documentElement){const s=getComputedStyle(a);if(s.transform&&s.transform!=='none'){tf=a;break}a=a.offsetParent}if(!tf){let p=el.parentElement;while(p&&p!==document.documentElement){const s=getComputedStyle(p);if(s.transform&&s.transform!=='none'){tf=p;break}p=p.parentElement}}if(tf){tf.style.transform='none'}let r=el.getBoundingClientRect();if(!(r.x>=0&&r.x+40<innerWidth)){el.style.position='fixed';el.style.left='320px';el.style.top='60px';el.style.zIndex='99999';el.style.background='#fff';el.style.maxHeight=(innerHeight-90)+'px';el.style.overflow='auto'}const r2=el.getBoundingClientRect();return 'tf='+(tf?String(tf.className).slice(0,42):'none')+' x='+Math.round(r.x)+' -> '+Math.round(r2.x)})()`
const cardPos = (id) => `(()=>{const cands=[...document.querySelectorAll('${CARD}')].filter(x=>(x.querySelector('[itemid]')||x).getAttribute('itemid')===${JSON.stringify(id)});if(!cands.length)return {err:'nocard'};const seen=[];for(const c of cands){const r=c.getBoundingClientRect();if(r.width<10||r.height<10){seen.push(['tiny',Math.round(r.x)]);continue}const cx=Math.round(r.x+r.width/2),cy=Math.round(r.y+r.height/2);if(cx<0||cy<0||cx>innerWidth||cy>innerHeight){seen.push(['off',Math.round(r.x),Math.round(r.y)]);continue}const e=document.elementFromPoint(cx,cy);if(!e||!c.contains(e)){seen.push(['hid',Math.round(r.x),Math.round(r.y)]);continue}return {x:cx,y:cy}}return {err:'noclick',n:cands.length,seen}})()`
// 卡片不在视口内（素材弹窗上方/下方）时先滚动到可见区再取坐标，否则点击落空、勾选静默丢失（2026-12-09 修）
const scrollCardIntoView = (id) => `(()=>{const cands=[...document.querySelectorAll('${CARD}')].filter(x=>(x.querySelector('[itemid]')||x).getAttribute('itemid')===${JSON.stringify(id)});if(!cands.length)return 'nocard';const v=cands.filter(x=>{const r=x.getBoundingClientRect();return r.width>=10&&r.height>=10});if(!v.length)return 'tiny';for(const c of v){const r=c.getBoundingClientRect();if(r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth)return 'inview';try{c.scrollIntoView({block:'center',inline:'center'})}catch(e){c.scrollIntoView()}}return 'scrolled'})()`
// 批量读每张卡的选中态（id → 1/0/-1）：勾选后按真实状态记账，不再把「打算勾」当「已勾」
const selMapJs = '(()=>{const SEL=/selected|checked/i,UN=/(un|dis)selected|unchecked|not-selected/i;const k=(e)=>String(e.className||"");const f=(c)=>{if(SEL.test(k(c))&&!UN.test(k(c)))return 1;const cb=c.querySelector("input[type=checkbox],input[type=radio]");if(cb)return cb.checked?1:0;const ac=c.getAttribute("aria-checked");if(ac==="true")return 1;if(ac==="false")return 0;for(const d of c.querySelectorAll("*")){const kk=k(d);if(SEL.test(kk)&&!UN.test(kk))return 1}return -1};const out={};for(const c of document.querySelectorAll("' + CARD + '")){const w=c.querySelector("[itemid]")||c;const id=w.getAttribute("itemid");if(!id)continue;const r=c.getBoundingClientRect();if(r.width<10||r.height<10)continue;const s=f(c);if(out[id]===undefined||(s===1&&out[id]!==1))out[id]=s}return JSON.stringify(out)})()'
async function readSelMap(c) { try { return JSON.parse(await ev(c, selMapJs)) } catch (e) { return {} } }
const listPos = `(()=>[...document.querySelectorAll('${CARD}')].slice(0,6).map(c=>{const r=c.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]}))()`
const resetScroll = `(()=>{let n=0;for(const el of document.querySelectorAll('*')){const s=getComputedStyle(el);if((s.overflowX==='auto'||s.overflowX==='scroll')&&el.scrollWidth>el.clientWidth+4){if(el.scrollLeft!==0){el.scrollLeft=0;n++}}}return n})()`
const filterFind = `(()=>{const ins=[...document.querySelectorAll('input[type=checkbox]')];for(const i of ins){const lab=((i.closest('label')||i.parentElement||{}).innerText||'');if(lab.includes('过滤不良素材'))return i}return null})()`
const filterToggle = `(()=>{const i=${filterFind};if(!i)return 'NOBOX';i.click();return 'OK'})()`

async function pollCards(c, maxMs) {
  const t0 = Date.now(); let ids = []
  while (Date.now() - t0 < maxMs) {
    ids = await ev(c, listCards)
    if (ids.length) return ids
    await sleep(400)
  }
  return ids
}

async function selectCards(c, ids) {
  // 多轮：不在可视区的卡（弹窗第二屏 / 横向滚动区外）先滚动让它进视野，下一轮再点，直到全部点完 —— 不允许静默 skipped
  let clicked = 0, retried = 0, already = 0
  const unknown = []
  let pending = ids.slice()
  for (let pass = 0; pass < 10 && pending.length; pass++) {
    const next = []
    for (const id of pending) {
      await ev(c, scrollCardIntoView(id))
      await sleep(160)
      const p = await ev(c, cardPos(id))
      if (!p || p.err || typeof p.x !== 'number') { next.push(id); continue }
      await sleep(120)
      // 已经勾上的卡绝不点：开关式复选框，二次点击=取消勾选
      if ((await ev(c, isSel(id))) === 1) { already++; continue }
      await click(c, p.x, p.y)
      clicked++
      let st = await waitSel(c, id, 1200)
      if (st !== 1) {
        if (st === 0) {
          const p2 = await ev(c, cardPos(id))
          if (p2 && typeof p2.x === 'number' && (await ev(c, isSel(id))) === 0) { await click(c, p2.x, p2.y); retried++; st = await waitSel(c, id, 1200) }
        }
        if (st !== 1) unknown.push(id)
      }
    }
    if (!next.length) { pending = []; break }
    for (let k = 0; k < 2; k++) { await ev(c, scrollStep); await sleep(450) }
    pending = next
  }
  let why = null
  const skipped = pending.length
  if (skipped) { try { why = JSON.stringify(await ev(c, chainInfo(pending[0]))) } catch (e) { why = 'chainInfo-fail' } }
  // 勾选后按真实状态核对：没点上的卡必须暴露出来，不能静默跳过（2026-12-09 修）
  const actual = await readSelMap(c)
  const verified = ids.filter((id) => actual[String(id)] === 1).length
  const failed = ids.filter((id) => actual[String(id)] === 0).map(String)
  return { clicked, retried, skipped, already, unknown, why, verified, failed }
}

// 让素材弹窗里的滚动容器往前走一屏（横向那一排卡在第 2 屏，只点视口内的卡必然漏）
const scrollStep = '(()=>{const roots=[...document.querySelectorAll("[class*=create-material]")];const els=new Set();for(const r of roots){let a=r;for(let i=0;i<8&&a;i++,a=a.parentElement)els.add(a)}let n=0;for(const el of els){if(el===document.body||el===document.documentElement)continue;const rc=el.getBoundingClientRect();if(!rc||rc.width<10)continue;const s=getComputedStyle(el);if((s.overflowX==="auto"||s.overflowX==="scroll")&&el.scrollWidth>el.clientWidth+4){el.scrollLeft=Math.min(el.scrollLeft+Math.round(el.clientWidth*0.8),el.scrollWidth-el.clientWidth);n++}if((s.overflowY==="auto"||s.overflowY==="scroll")&&el.scrollHeight>el.clientHeight+4&&el.clientHeight>200){el.scrollTop=Math.min(el.scrollTop+Math.round(el.clientHeight*0.6),el.scrollHeight-el.clientHeight);n++}}return n})()'

// 供 copy.mjs 复用：在已打开的「添加视频」弹窗里按名单逐个抖音号全选，返回结构化日志
export async function pickAllOnTarget(target, names, onlyIds, onlyRows, wlOpt) {
  const ONLY = Array.isArray(onlyIds) && onlyIds.length ? new Set(onlyIds.map(String)) : null
  const WL = wlOpt && wlOpt.titles instanceof Set && wlOpt.titles.size ? wlOpt : null
  const WL_DRY = !!(WL && WL.dry)
  let wlClicked = 0
  let wlDup = 0
  const wlVerify = { picked: 0, selected: 0, failed: [] }
  const wlDetail = []
  const mlibAwemes = []
  const c = await connect(target)
  const modalOpen = await ev(c, `(()=>/已选择\\s*\\d+\\/200/.test(document.body.innerText))()`)
  if (!modalOpen) return { error: '「添加视频」弹窗没开，先点「添加视频」' }
  await ev(c, resetScroll)
  
  const log = []
  const matchedIds = new Set()
  const matchedTitles = []
  const OROWS = Array.isArray(onlyRows) ? onlyRows : []
  const IMGS = new Set(OROWS.map((r) => (r && typeof r === 'object' ? String(r.img || '') : '')).filter(Boolean))
  const WHITE = OROWS.map((r) => (r && typeof r === 'object' ? String(r.row || '') : String(r))).map((r) => r.replace(/[\s\u00a0]+/g, '')).filter(Boolean)
  const USE_IMG = IMGS.size > 0
  const DRY = process.env.QC_ONLY_DRYRUN === '1'
  const DUMP = process.env.QC_DUMP_CARDS === '1'
  const cardsAll = []
  console.log('MATCH-MODE ' + (USE_IMG ? 'img' : 'title') + ' imgs=' + IMGS.size + ' rows=' + WHITE.length)
  console.log('WHITE-SAMPLE ' + JSON.stringify(WHITE.slice(0, 2).map((t) => t.slice(0, 50))) + ' IMG-SAMPLE ' + JSON.stringify([...IMGS].slice(0, 2)))
  let onlyClicked = 0
  let onlyDiag = null
  const fixRes = 'skip'
  for (const name of names) {
    let r = await ev(c, clickTab(name))
    // 切号后 tab 列表偶尔还未渲染完，重试几次再判定失败
    for (let i = 0; i < 4 && r !== 'OK'; i++) { await sleep(900); r = await ev(c, clickTab(name)) }
    if (r !== 'OK') { log.push({ name, err: r }); continue }
    await ev(c, resetScroll)
    const wc = await matWait(ad(c), { maxMs: 8000 })
    let ids = wc.cards.map((x) => String(x.id))
    if (wc.slow) console.log('ACCT-SLOW ' + name + ' ' + wc.ms + 'ms no-card')
    const before = await ev(c, getSel)
    if (DUMP) {
      try {
        const arr = JSON.parse(await ev(c, '(() => { const out = []; for (const c of document.querySelectorAll("' + CARD + '")) { const w = c.querySelector("[itemid]") || c; const id = w.getAttribute("itemid"); if (!id) continue; out.push([id, String(w.getAttribute("title") || ""), String(w.getAttribute("createtime") || ""), String(w.getAttribute("authoruid") || ""), String(w.getAttribute("awemeuid") || "")]) } return JSON.stringify(out) })()'))
        for (const a of arr) cardsAll.push({ tab: name, id: a[0], title: a[1], createtime: a[2], authoruid: a[3], awemeuid: a[4] })
      } catch (e) { console.log('DUMP-ERR ' + String(e.message).slice(0, 80)) }
    }
    let sel = { clicked: 0, retried: 0, skipped: 0, already: 0, unknown: [] }
    if (WL) {
      const wr = await selectByWhitelist(c, WL, 45000, WL_DRY)
      sel = { clicked: wr.clicked, retried: 0, skipped: 0, already: wr.already, unknown: [], cards: wr.cardsSeen, hit: wr.hitTitles.length, recent: wr.recent }
      wlDup += wr.dupSkip || 0
      for (const d of (wr.detail || [])) wlDetail.push({ aweme: name, id: d.id, title: d.title, ct: d.ct, why: d.why })
      for (const id of wr.picked) matchedIds.add(String(id))
      for (const t of wr.hitTitles) matchedTitles.push(t)
      wlClicked += wr.clicked
      if (wr.verify) {
        wlVerify.picked += wr.verify.picked
        wlVerify.selected += wr.verify.verified
        for (const id of (wr.verify.failed || [])) wlVerify.failed.push(String(id))
        if (wr.verify.picked !== wr.verify.verified) console.log('WL-VERIFY ' + JSON.stringify({ aweme: name, picked: wr.verify.picked, verified: wr.verify.verified, failed: (wr.verify.failed || []).length }))
      }
      if (Array.isArray(wr.cards) && wr.cards.length) {
        mlibAwemes.push({ name: name, cards: wr.cards.map((cd) => ({ vid: String(cd.id), uid: String(cd.uid || ''), title: String(cd.title || ''), ct: Number(cd.ct) || 0, sel: cd.sel ? 1 : 0 })) })
      }
      await ev(c, resetScroll)
    } else if (ONLY) {
      const rowsTab = OROWS.filter((r0) => r0 && typeof r0 === 'object' && (String(r0.aweme || '') === name || String(r0.awemeId || '') === name))
      const rowsUse = rowsTab.length ? rowsTab : OROWS
      if (!rowsTab.length) console.log('FALLBACK-ALL ' + name)
      const whiteTab = rowsUse.map((r0) => (r0 && typeof r0 === 'object' ? String(r0.row || '') : String(r0))).map((s) => s.replace(/[\s\u00a0]+/g, '')).filter(Boolean)
      const r = await selectOnly(c, ONLY, whiteTab, 25000, IMGS, USE_IMG, DRY)
      sel = { clicked: r.clicked, retried: 0, skipped: 0, already: 0, unknown: [], picked: r.picked }
      onlyDiag = r.diag || null
      for (const id of r.picked) matchedIds.add(String(id))
      for (const t of r.pickedTitles) matchedTitles.push(t)
      onlyClicked += r.clicked
      await ev(c, resetScroll)
    } else if (ids.length) sel = await selectCards(c, ids)
    const after = await ev(c, getSel)
    log.push({ name, cards: ids.length, before, after, delta: after - before, clicked: sel.clicked, retried: sel.retried, already: sel.already, unknown: sel.unknown, skipped: sel.skipped, why: sel.why, pos: await ev(c, listPos), note: ids.length ? undefined : '该号主页无可见素材（按空号跳过）' })
  }
  if (DUMP) {
    const fsmod = await import('node:fs')
    fsmod.writeFileSync(process.env.QC_DUMP_FILE || 'cards-dump.json', JSON.stringify(cardsAll))
    console.log('DUMP-WROTE ' + cardsAll.length)
  }
  let onlyInfo = null
  if (ONLY) {
    const matchedRows = WHITE.filter((r) => matchedTitles.some((t) => r.indexOf(t) >= 0))
    const missRow = WHITE.filter((r) => matchedRows.indexOf(r) < 0)
    const missId = WHITE.length ? [] : [...ONLY].filter((id) => !matchedIds.has(id))
    onlyInfo = { want: WHITE.length || ONLY.size, matched: WHITE.length ? matchedRows.length : matchedIds.size, missing: missRow.slice(0, 10).map((r) => r.slice(0, 90)).concat(missId.slice(0, 10)), missingCount: missRow.length + missId.length, clicked: onlyClicked }
    console.log('CARD-DIAG ' + JSON.stringify(onlyDiag))
    try { console.log('SRC-OPTS ' + JSON.stringify(await ev(c, '(() => { const es = [...document.querySelectorAll("[class*=select],[class*=Select]")].map((e) => String(e.innerText || "").replace(/[\s]+/g, " ").trim()).filter((t) => t); return es.slice(0, 15) })()'))) } catch (e) { console.log('SRC-OPTS err ' + String(e.message).slice(0, 80)) }
    if (onlyInfo.missingCount) console.log('ONLY-MISSING ' + onlyInfo.missingCount + ' ' + JSON.stringify(onlyInfo.missing))
  }
  let wlInfo = null
  if (WL) {
    const hitSet = new Set(matchedTitles)
    const miss = [...WL.titles].filter((t) => !hitSet.has(t))
    for (const d of wlDetail) console.log('WL-DETAIL ' + JSON.stringify({ aweme: d.aweme, vid: d.id, publish: fmtCt(d.ct), why: d.why, title: d.title.slice(0, 60) }))
    wlInfo = { titles: WL.titles.size, hit: hitSet.size, miss: miss.length, missSample: miss.slice(0, 8).map((t) => t.slice(0, 50)), dry: WL_DRY, clicked: wlClicked, dupSkipped: wlDup, detail: wlDetail, verify: { picked: wlVerify.picked, selected: wlVerify.selected, failed: wlVerify.failed.length } }
    console.log('WHITELIST ' + JSON.stringify({ titles: WL.titles.size, hit: hitSet.size, miss: miss.length, clicked: wlClicked, dupSkipped: wlDup, dry: WL_DRY }))
  }
  if (DRY) {
    const cx = await ev(c, '(() => { const bs = [...document.querySelectorAll("button")].filter((b) => b.innerText.trim() === "取消" && b.getBoundingClientRect().width > 0); if (!bs.length) return "NOCANCEL"; const r = bs[bs.length - 1].getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] })()')
    if (Array.isArray(cx)) { await click(c, cx[0], cx[1]); await sleep(800) }
    return { ok: true, dryRun: true, submitted: false, only: onlyInfo, whitelist: wlInfo, log }
  }
  // 提交前必须切到「有勾选的抖音号」tab：平台只允许在有选中的号下点「确定」，
  // 否则确定是灰的、点了不生效（2026-12-04 用户要求）
  // 勾选没落地就绝不提交：以前这里照样点「确定」，计划只落进少数素材（2026-12-09 修）
  if (WL && !WL_DRY && wlVerify.picked > wlVerify.selected) {
    const n = wlVerify.picked - wlVerify.selected
    console.log('PICK-VERIFY-FAIL ' + JSON.stringify({ picked: wlVerify.picked, selected: wlVerify.selected, missed: n, failed: wlVerify.failed.length, sample: wlVerify.failed.slice(0, 8) }))
    return { ok: false, fix: fixRes, submitted: false, verifyFail: true, verify: { picked: wlVerify.picked, selected: wlVerify.selected, failed: wlVerify.failed }, totalVideos: null, only: onlyInfo, whitelist: wlInfo, log, matlib: mlibAwemes.length ? { source: 'plan-copy', awemes: mlibAwemes } : null }
  }
  const selTabs = log.filter((x) => x && !x.err && ((x.after || 0) > 0 || (x.clicked || 0) > 0)).map((x) => ({ name: x.name, after: x.after || 0 }))
  selTabs.sort((a, b) => b.after - a.after)
  let submitted = false
  let submitTab = null
  let submitWhy = selTabs.length ? null : 'no-selection'
  for (const cand of selTabs) {
    let r = await ev(c, clickTab(cand.name))
    for (let i = 0; i < 3 && r !== 'OK'; i++) { await sleep(800); r = await ev(c, clickTab(cand.name)) }
    if (r !== 'OK') { submitWhy = 'tab-click:' + r; continue }
    await sleep(800)
    const cur = await ev(c, getSel)
    const st = await ev(c, okState)
    console.log('SUBMIT-TAB ' + JSON.stringify({ tab: cand.name, sel: cur, btn: st && st.enabled ? 'enabled' : (st ? 'disabled' : 'nobtn') }))
    if (cur > 0 && st && st.enabled) {
      await click(c, st.x, st.y)
      let closed = false
      for (let i = 0; i < 24; i++) {
        await sleep(600)
        const open = await ev(c, modalOpenJs)
        if (!open) { closed = true; break }
      }
      if (closed) { submitted = true; submitTab = cand.name; break }
      submitWhy = 'popup-not-closed'
    } else if (cur > 0) { submitWhy = 'btn-disabled' }
  }
  if (!submitted) console.log('SUBMIT-FAIL ' + JSON.stringify({ why: submitWhy, tabs: selTabs.map((t) => t.name) }))
  const total = await ev(c, `(()=>{const m=document.body.innerText.match(/共\\d+个视频/);return m?m[0]:null})()`)
  return { ok: true, fix: fixRes, submitted, totalVideos: total, only: onlyInfo, whitelist: wlInfo, log, matlib: mlibAwemes.length ? { source: 'plan-copy', awemes: mlibAwemes } : null }
}

// 白名单模式（2026-12-04 用户定）：只勾「标题命中白名单」或「发布时间在近 N 天内」的卡片。
// 同名标题（同一条创意多次上传）只勾「创建时间与白名单最接近」的那一张，其余打 SKIP-DUP。
// 两段式：先只读滚动把当前号的卡片全部读出来，再定 winners，最后交给 selectCards 统一点击
// （selectCards 自带多轮滚动、已选跳过、绝不二次点击开关式复选框）。
const ad = (c) => ({ ev: (e) => ev(c, e) })
async function collectCards(c, maxMs) {
  const r = await matCollect(ad(c), { maxMs: maxMs || 45000 })
  return r.cards
}
async function collectCardsLegacy(c, maxMs) {
  const seen = new Map()
  let idle = 0
  const t0 = Date.now()
  while (Date.now() - t0 < maxMs && idle < 2) {
    let arr = []
    try { arr = JSON.parse(await ev(c, cardMeta)) } catch (e) { arr = [] }
    let added = 0
    for (const a of arr) {
      const id = String(a[0])
      if (seen.has(id)) continue
      seen.set(id, { id, title: String(a[1] || ''), ct: Number(a[2] || 0) || 0, uid: String(a[3] || ''), sel: Number(a[4]) === 1 ? 1 : 0 })
      added++
    }
    idle = added ? 0 : idle + 1
    if (!added && idle >= 2) break
    const moved = await ev(c, scrollStep)
    await sleep(400)
    if (!moved && idle >= 2) break
  }
  return [...seen.values()]
}
// 白名单里同一标题可能对应多次上传（cts），取距离最近的一次作为参照
function nearestCt(cardMs, refs) {
  let best = Infinity
  for (const w of refs) { const d = Math.abs(cardMs - w); if (d < best) best = d }
  return best
}
async function selectByWhitelist(c, WL, maxMs, DRY) {
  const WLSET = WL.titles
  const RULE = WL.rule || null
  const cutoff = WL.cutoff || 0
  const CTMAP = WL.ctMap || null
  const cards = await collectCards(c, maxMs)
  const winners = []
  const hitTitles = new Set()
  const dupSkip = []
  let recent = 0
  let blk = 0
  let fallback = 0
  // 1.1.16 判据：黑名单（消耗高 + ROI 低）一票否决；白名单按「标题 + 发布时间消歧」判定
  const clsOf = (cd) => {
    if (RULE) return classify(RULE, cd.title, cd.ct).cls
    const t = normTitle(cd.title)
    return (t && WLSET.has(t)) ? "wl" : "mid"
  }
  const groups = new Map()
  for (const cd of cards) {
    const t = normTitle(cd.title)
    const k = clsOf(cd)
    if (k === "blk") { blk++; continue }
    const wlHit = k === "wl"
    const recentHit = cutoff > 0 && cd.ct * 1000 >= cutoff
    if (!wlHit && !recentHit) continue
    if (wlHit) hitTitles.add(t)
    if (recentHit && !wlHit) { recent++; winners.push({ ...cd, why: "recent" }); continue }
    if (!groups.has(t)) groups.set(t, [])
    groups.get(t).push(cd)
  }
  for (const [t, arr] of groups) {
    if (arr.length === 1) { winners.push({ ...arr[0], why: "wl" }); continue }
    const ref = CTMAP && CTMAP.get ? CTMAP.get(t) : null
    let best = null, bestD = Infinity
    for (const cd of arr) {
      const d = ref && ref.length ? nearestCt(cd.ct * 1000, ref) : -cd.ct * 1000
      const idn = Number(cd.id) || 0
      if (!best || d < bestD || (d === bestD && idn > (Number(best.id) || 0))) { best = cd; bestD = d }
    }
    winners.push({ ...best, why: "wl" })
    for (const s of arr) if (s !== best) dupSkip.push({ id: s.id, ct: s.ct, title: t.slice(0, 40) })
  }
  // 兜底（2026-12-09 用户定，默认开）：该号跑完白名单/近 7 天后一张都没勾、且原本也没勾选 → 取最近发布 3 条（排除黑名单）
  if (!winners.length && !cards.some((cd) => cd.sel === 1)) {
    const ok = cards.filter((cd) => clsOf(cd) !== "blk")
    ok.sort((a, b) => (Number(b.ct) || 0) - (Number(a.ct) || 0))
    for (const cd of ok.slice(0, FALLBACK_TOP)) winners.push({ ...cd, why: "fallback" })
    fallback = winners.length
    if (fallback) console.log("FALLBACK picked=" + fallback)
  }
  if (blk || fallback) console.log("SELRULE " + JSON.stringify({ black: blk, fallback, wl: hitTitles.size, recent }))
  if (dupSkip.length) console.log('SKIP-DUP ' + dupSkip.length + ' ' + JSON.stringify(dupSkip.slice(0, 8)))
  const picked = winners.map((x) => x.id)
  let clicked = 0, already = 0, unknown = 0
  let verify = { picked: picked.length, verified: 0, failed: [] }
  if (DRY) { clicked = picked.length; verify.verified = picked.length }
  else if (picked.length) {
    await ev(c, resetScroll)
    await sleep(300)
    const r = await selectCards(c, picked)
    clicked = r.clicked; already = r.already; unknown = r.unknown.length
    verify = { picked: picked.length, verified: r.verified, failed: r.failed || [] }
  }
  const pickedSet = new Set(picked.map(String))
  // 素材库按真实勾选态写（勾选失败的卡记 0），避免下游把「打算勾」当「已勾」
  const actualMap = DRY ? null : await readSelMap(c)
  const cardsOut = cards.map((cd) => {
    const v = actualMap ? actualMap[String(cd.id)] : undefined
    const on = actualMap && Object.keys(actualMap).length ? (v === 1 ? 1 : 0) : ((pickedSet.has(String(cd.id)) || cd.sel === 1) ? 1 : 0)
    return { id: String(cd.id), uid: String(cd.uid || ''), title: String(cd.title || ''), ct: Number(cd.ct) || 0, sel: on }
  })
  return {
    clicked, already, unknown, cardsSeen: cards.length, recent, blk, fallback, hitTitles: [...hitTitles], picked, cards: cardsOut, verify,
    dupSkip: dupSkip.length,
    detail: winners.map((x) => ({ id: String(x.id), title: String(x.title || ''), ct: Number(x.ct) || 0, why: x.why || 'wl' })),
    dupDetail: dupSkip.slice(0, 50),
  }
}
function titleOf(id) {
  return '(() => { const ws = [...document.querySelectorAll("' + CARD + '")].map((x) => x.querySelector("[itemid]")).filter((x) => x && x.getAttribute("itemid") === ' + JSON.stringify(String(id)) + '); if (!ws.length) return ""; return String(ws[0].getAttribute("title") || "").replace(/[\s\u00a0]+/g, "") })()'
}

async function selectOnly(c, ONLY, WHITE, maxMs, IMGS, USE_IMG, DRY) {
  const seen = new Set(); const picked = new Set(); const pickedTitles = []; const sample = []; let clicked = 0; let idle = 0
  const __report = () => { try { console.log('ONLY-SAMPLE ' + JSON.stringify(sample)) } catch (e) {} }
  const t0 = Date.now()
  while (Date.now() - t0 < maxMs && idle < 2) {
    let ids = []
    try { ids = await ev(c, listCards) } catch (e) { ids = [] }
    let added = 0
    for (const id of ids) if (!seen.has(id)) { seen.add(id); added++ }
    const hits = []
    if (WHITE.length) {
      let pairs = []
      try { pairs = JSON.parse(await ev(c, allCards)) } catch (e) { pairs = [] }
      for (const pr of pairs) {
        const id = pr[0]; const raw = String(pr[1] || '')
        if (picked.has(id)) continue
        const t = raw.replace(/[\s\u00a0]+/g, '')
        if (sample.length < 6 && t) sample.push(t.slice(0, 60))
        if (!t && !USE_IMG) continue
        const hit = USE_IMG ? IMGS.has(String(pr[2] || '')) : WHITE.some((r) => r.indexOf(t) >= 0)
        if (hit) hits.push([id, t])
      }
    } else if (ONLY) {
      for (const id of ids) if (ONLY.has(String(id)) && !picked.has(id)) hits.push([id, ''])
    }
    for (const hp of hits) {
      const id = hp[0]; const t = hp[1]
      if (picked.has(id)) continue
      if (!DRY) {
        const p = await ev(c, cardPos(id))
        if (!p || p.err || typeof p.x !== 'number') continue
        if ((await ev(c, isSel(id))) !== 1) { await click(c, p.x, p.y); clicked++ }
      } else clicked++
      picked.add(id)
      if (t) pickedTitles.push(t)
      await sleep(120)
    }
    idle = added ? 0 : idle + 1
    const moved = await ev(c, scrollStep)
    await sleep(350)
    if (!moved && !added) break
  }
  const diag = await ev(c, '(() => { const cards=[...document.querySelectorAll("' + CARD + '")].slice(0,3); return cards.map((c) => { const w=c.querySelector("[itemid]")||c; const attrs={}; for (const a of w.attributes) attrs[a.name]=String(a.value).slice(0,90); const img=c.querySelector("img"); return { itemid:w.getAttribute("itemid"), attrs, img:img?String(img.src).slice(0,180):null, text:(c.innerText||"").replace(/\s+/g," ").slice(0,120), html:String(c.outerHTML).slice(0,400) } }) })()')
  console.log('ONLY-SAMPLE ' + JSON.stringify(sample))
  return { clicked, seen: [...seen], picked: [...picked], pickedTitles, diag }
}

async function main() {
  const arg = process.argv[2]
  const names = arg ? arg.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean) : namesFor(null)
  if (!names.length) { console.log(JSON.stringify({ error: '没有抖音号名单：把名字用逗号串起来传进来' })); process.exit(1) }
  const pages = (await j('/json/list')).filter((t) => t.type === 'page')
  const target = pages.find((p) => p.url.includes('qianchuan')) || pages[0]
  const res = await pickAllOnTarget(target, names)
  if (res.error) { console.log(JSON.stringify(res)); process.exit(1) }
  console.log(JSON.stringify(res, null, 1))
  process.exit(0)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()