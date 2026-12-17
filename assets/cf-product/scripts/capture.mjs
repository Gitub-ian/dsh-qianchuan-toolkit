#!/usr/bin/env node
// 抓取乘方-推商品计划参数：列表搜 ID -> 唯一命中 -> 详情页 抖音号/素材 -> params.json
// 用法: node capture.mjs <aavid> <planId> <outJson> [newDateSuffix]
import fs from 'node:fs';
import { sleep } from '../../live-control/scripts/cdp-lib.mjs';
import { connect, listPages } from './cdpconn.mjs';
import { ensureProductList } from './listtab.mjs';
// 复制技能固定连 9223 的独立浏览器实例（与 9222 的巡航实例物理隔离，互不抢标签）。
process.env.QC_CDP_PORT = process.env.QC_CDP_PORT || '9223';

const __d = new Date();
const __def = String(__d.getMonth() + 1).padStart(2, '0') + String(__d.getDate()).padStart(2, '0');
const aavid = process.argv[2], planId = process.argv[3], outFile = process.argv[4], suffix = process.argv[5] || __def;
if (!aavid || !planId || !outFile) { console.log('usage: node capture.mjs <aavid> <planId> <outJson> [suffix]'); process.exit(2); }
const listUrl = 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + aavid + '&campaignType=1&uniTab=ad&uniVideoTab=1&overallPromViewTab=plan';
const t0 = Date.now();
const mark = (l, e) => console.log('[' + ((Date.now() - t0) / 1000).toFixed(1) + 's] ' + l + (e ? ' ' + e : ''));
setTimeout(() => { console.log('[WATCHDOG] 超时退出'); process.exit(9) }, Number(process.env.QC_WATCHDOG || 240000));

async function prepFn() {
  const pid = window.__qcArg;
  const T = (s) => (s || '').replace(/[\s\u00a0]+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const tab = [...document.querySelectorAll('.aurora-qc-tabs-tab-btn')].find((x) => T(x.innerText) === '商品');
  if (tab) { tab.click(); await sleep(5000) }
  const ct = (w) => { const els = [...document.querySelectorAll('*')].filter((x) => x.children.length === 0 && T(x.innerText) === w && x.getBoundingClientRect().width > 0); if (!els.length) return 'miss'; els[els.length - 1].click(); return 'ok' };
  ct('计划视图'); await sleep(1500); ct('商品自选'); await sleep(5000);
  const inp = [...document.querySelectorAll('input')].find((x) => /回车搜索|计划名称|计划ID/.test(x.placeholder || ''));
  if (!inp) return JSON.stringify({ err: 'noinput', ph: [...document.querySelectorAll('input')].map((i) => i.placeholder).slice(0, 10) });
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  set.call(inp, pid); inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  await sleep(8000);
  const rows = [...document.querySelectorAll('tbody tr')].map((r) => T(r.innerText)).filter((t) => t.indexOf('ID：') >= 0);
  const row = [...document.querySelectorAll('tbody tr')].find((r) => T(r.innerText).includes(pid));
  if (rows.length !== 1 || !row) return JSON.stringify({ err: 'notunique', n: rows.length });
  const raw = T(rows[0]).split(' ID')[0];
  // 列表行名可能带平台状态标签（[扶持中] / [投放中] / [已暂停] …），标签不是计划名的一部分，剥掉再点
  const name = raw.replace(/^[[【]\s*(?:扶持中|已暂停|投放中|已删除|审核中|删除中)\s*[\]】]\s*/, '');
  const nameEl = [...row.querySelectorAll('*')].find((e) => e.children.length === 0 && (T(e.innerText) === raw || T(e.innerText) === name));
  if (!nameEl) return JSON.stringify({ err: 'noname', name });
  nameEl.click(); await sleep(4500);
  return JSON.stringify({ row: rows[0], name });
}

async function awemesFn() {
  const pid = window.__qcArg;
  const T = (s) => (s || '').replace(/[\s\u00a0]+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ct = (w) => { const els = [...document.querySelectorAll('div,span,li,a,button')].filter((x) => T(x.innerText) === w && x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().y < 210); if (!els.length) return 'miss'; els[els.length - 1].click(); return 'ok' };
  const tabRes = ct('抖音号');
  await sleep(4000);
  const parse = () => {
    const out = [];
    const rows = [...document.querySelectorAll('tr')].filter((r) => {
      const t = r.innerText || '';
      if (!/编辑/.test(t) || !/删除/.test(t)) return false;
      if (/已删除/.test(t)) return false;
      if (t.indexOf('无抖音号') >= 0) return false;
      if (t.indexOf(pid) >= 0) return false;
      if (!/ID：/.test(t)) return false;
      return true;
    });
    for (const r of rows) {
      const t = T(r.innerText);
      const m = t.match(/^(.{1,40}?)\s*ID：([A-Za-z0-9_.\-]+)/);
      if (!m) continue;
      const name = m[1].trim();
      const id = m[2];
      const allIds = [...t.matchAll(/ID：([A-Za-z0-9_.\-]+)/g)].map((x) => x[1]);
      const prodId = allIds.find((x) => /^\d{15,}$/.test(x)) || '';
      const seg = t.indexOf('渠道品') >= 0 ? t.slice(t.indexOf('渠道品') + 3, t.indexOf('ID：' + prodId)) : '';
      out.push({ name, id, prodId, prodName: T(seg) });
    }
    return out;
  };
  let all = parse();
  const pagerItems = () => [...document.querySelectorAll('li.main-vmok-plugin-page-turner__item')].filter((e) => /^\d+$/.test(T(e.innerText)) && e.getBoundingClientRect().x > 1000);
  const pages = pagerItems().map((e) => T(e.innerText));
  for (const p of pages) {
    if (p === '1') continue;
    const li = pagerItems().find((e) => T(e.innerText) === p);
    if (!li) continue;
    li.click(); await sleep(2800);
    all = all.concat(parse());
  }
  const seen = new Map();
  for (const a of all) { if (!seen.has(a.id)) seen.set(a.id, a) }
  const list = [...seen.values()];
  const prod = {};
  for (const a of list) { if (a.prodId && !prod[a.prodId]) prod[a.prodId] = a.prodName }
  return JSON.stringify({ tabRes, pages, count: list.length, list, products: prod });
}

async function matFn() {
  const T = (s) => (s || '').replace(/[\s\u00a0]+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ct = (w) => { const els = [...document.querySelectorAll('div,span,li,a,button')].filter((x) => T(x.innerText) === w && x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().y < 210); if (!els.length) return 'miss'; els[els.length - 1].click(); return 'ok' };
  ct('素材'); await sleep(3500);
  const t = T(document.body.innerText);
  const m = (t.match(/共\s*\d+\s*个视频/) || [])[0] || null;
  const i = t.indexOf('视频');
  return JSON.stringify({ mat: m, snip: i >= 0 ? t.slice(Math.max(0, i - 60), i + 60) : t.slice(0, 160) });
}

async function matListFn() {
  const T = (s) => (s || '').replace(/[\s\u00a0]+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ct = (w) => { const els = [...document.querySelectorAll('div,span,li,a,button')].filter((x) => T(x.innerText) === w && x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().y < 210); if (!els.length) return 'miss'; els[els.length - 1].click(); return 'ok' };
  ct('素材'); await sleep(3500);
  const sampleH = [];
  const parse = () => {
    const byId = new Map();
    const nodes = [...document.querySelectorAll('div,tr,li')].filter((e) => { const t = e.innerText || ''; return /素材ID[：:]\s*[0-9]{8,}/.test(t) && /\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/.test(t) });
    for (const r of nodes) {
      const t = (r.innerText || '').replace(/[\s\u00a0]+/g, ' ');
      const m = t.match(/素材ID[：:]\s*([0-9]{8,})/);
      if (!m) continue;
      if (sampleH.length < 2) sampleH.push(String(r.outerHTML).slice(0, 900));
      const img = r.querySelector('img');
      const src = img ? String(img.src || '') : '';
      const km = src.match(/tos-cn-[^\/]+\/([^~?]+)/);
      const key = km ? km[1] : '';
      const am = t.match(/([^\s]{1,30})\s+ID[：:]\s*([A-Za-z0-9_]{5,})\s*-\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/);
      const rec = { id: m[1], row: t.slice(0, 400), img: key, aweme: am ? am[1] : '', awemeId: am ? am[2] : '', date: am ? am[3] : '' };
      const prev = byId.get(m[1]);
      if (!prev || t.length < prev.row.length) byId.set(m[1], rec);
    }
    return [...byId.values()];
  };
  const pagerItems = () => [...document.querySelectorAll('li.main-vmok-plugin-page-turner__item')].filter((e) => /^\d+$/.test(T(e.innerText)) && e.getBoundingClientRect().x > 1000);
  let all = parse();
  const pages = pagerItems().map((e) => T(e.innerText));
  for (const p of pages) {
    if (p === '1') continue;
    const li = pagerItems().find((e) => T(e.innerText) === p);
    if (!li) continue;
    li.click(); await sleep(2800);
    all = all.concat(parse());
  }
  const seen = new Set(); const list = [];
  for (const a of all) { if (!seen.has(a.id)) { seen.add(a.id); list.push(a) } }
  return JSON.stringify({ pages, count: list.length, list, sampleH });
}

async function pageFor() {
  try {
    const pages = await listPages();
    const hit = pages.find((t) => t.type === 'page' && (t.url || '').indexOf('overall-prom') >= 0 && (t.url || '').indexOf(aavid) >= 0);
    if (hit) return await connect('overall-prom', { id: hit.id });
    const any = pages.find((t) => t.type === 'page' && (t.url || '').indexOf('jinritemai') >= 0);
    if (any) return await connect('jinritemai', { id: any.id });
  } catch (e) { mark('pageFor', String(e.message).slice(0, 60)) }
  throw new Error('没有可用的千川标签页');
}

const page = await pageFor();
await page.send('Page.navigate', { url: listUrl }, 20000);
mark('nav-done');
await sleep(3000);
// 1.1.45：抓参数前统一确认列表在「商品自选」（同 listtab），失败先留证再继续（prepFn 里还有一次自带切 view）
try { await ensureProductList(page, { log: mark, sleep, needStatus: false, shotPath: (process.env.QC_WORKDIR || process.cwd()) + '/qc/listtab-capture.png' }) } catch (e) { mark('listtab-fail', String(e.message).slice(0, 120)) }
if (process.argv.includes('--deleted')) {
  await page.eval('(() => { const T = (s) => (s || "").replace(/[\s]+/g, " ").trim(); const a = [...document.querySelectorAll("*")].filter((x) => x.children.length === 0 && T(x.innerText) === "计划视图").pop(); if (a) a.click(); const b = [...document.querySelectorAll("*")].filter((x) => x.children.length === 0 && T(x.innerText) === "商品自选").pop(); if (b) b.click(); return 1 })()', undefined, 20000);
  await sleep(5000);
  const box = JSON.parse(await page.eval('(() => { const T = (s) => (s || "").replace(/[\s]+/g, " ").trim(); const leaf = [...document.querySelectorAll("*")].filter((x) => T(x.innerText) === "请筛选计划状态").pop(); if (!leaf) return "null"; let n = leaf; for (let i = 0; i < 5 && n; i++) { const r = n.getBoundingClientRect(); if (r.width > 120 && r.height > 20) return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }); n = n.parentElement } const r2 = leaf.getBoundingClientRect(); return JSON.stringify({ x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2) }) })()', undefined, 20000));
  const clk = async (x, y) => { await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }) };
  const key = async (k, vk) => { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }) };
  if (!box) { mark('status-miss'); throw new Error('找不到计划状态筛选框') }
  await clk(box.x, box.y); await sleep(1500);
  for (let i = 0; i < 6; i++) { await key('ArrowDown', 40); await sleep(220) }
  await key('Enter', 13); await sleep(3500);
  mark('status-deleted')
}
const run = (fn, arg, timeout) => page.eval('window.__qcArg=' + JSON.stringify(arg) + ';(' + fn.toString() + ')()', timeout);

let prep = null;
for (let attempt = 1; attempt <= 2 && !prep; attempt++) {
  const r = JSON.parse(await run(prepFn, planId, 60000));
  mark('prep-' + attempt, JSON.stringify(r).slice(0, 160));
  if (r.err === 'notunique' && attempt === 1) { await sleep(3000); continue }
  if (r.err) throw new Error('列表阶段失败: ' + JSON.stringify(r));
  prep = r;
}
const row = prep.row;
const aw = JSON.parse(await run(awemesFn, planId, 120000));
mark('awemes', 'count=' + aw.count + ' pages=' + JSON.stringify(aw.pages) + ' products=' + JSON.stringify(aw.products).slice(0, 120));
// 2026-12-04 用户要求：素材默认全选时不必进详情统计素材（还会超时），只有 only 模式才读清单
const wantMatList = process.argv.includes('--only') || process.env.QC_MAT_LIST === '1';
let mat = { mat: null };
let matList = { pages: [], count: 0, list: [] };
if (wantMatList) {
  mat = JSON.parse(await run(matFn, 0, 60000));
  mark('mat', JSON.stringify(mat));
  try {
    matList = JSON.parse(await run(matListFn, 0, 120000));
    mark('matlist', 'count=' + matList.count + ' pages=' + JSON.stringify(matList.pages));
  } catch (e) {
    mark('matlist-err', String(e.message).slice(0, 90));
  }
} else {
  mark('mat', 'skip(全选模式不统计素材清单)');
}

const nums = (row.match(/综合营销ROI目标\s*([0-9.]+)/) || [])[1] || '';
const budget = (row.match(/每日预算\s*([0-9.]+)/) || [])[1] || '';
const stateM = row.match(/投放中|已暂停|已结束|审核中|未开始/);
const state = stateM ? stateM[0] : '';
const metricM = row.match(/退款优化周期\s*(1小时|24小时)净成交/);
const metric = metricM ? (metricM[1] === '1小时' ? '1h' : '24h') : '';
const chip = (row.match(/(\d+)\s*抖音号/) || [])[1] || '';
const planName = prep.name || '';
let newName = planName;
// 1.1.14：先把末尾 bmd 剥掉再匹配，避免 …--1208bmd 变成 …1208bmd--1209bmd（最后由 wlPlanName 统一补一个 bmd）
const nameBase = /bmd$/i.test(planName) ? planName.replace(/bmd$/i, '') : planName;
if (/--\d{4}$/.test(nameBase)) newName = nameBase.replace(/--\d{4}$/, '--' + suffix);
else if (/--\d{4}/.test(nameBase)) newName = nameBase.replace(/--\d{4}(?!.*--\d{4})/, '--' + suffix);
else if (/-\d{4}$/.test(nameBase)) newName = nameBase.replace(/-\d{4}$/, '--' + suffix);
// 1.1.14：末尾 4 位形如日期（月01-12 日01-31）且前面不是字母数字时，原地替换日期（如 …（伍））1204 → …（伍））1209）
else if (/(?:^|[^0-9A-Za-z])(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(nameBase)) newName = nameBase.replace(/\d{4}$/, suffix);
else newName = nameBase + '--' + suffix;

const awemeNames = {};
const awemeIds = [];
for (const a of aw.list) { awemeIds.push(a.id); awemeNames[a.id] = a.name }
const prodIds = Object.keys(aw.products || {});
const params = {
  planName: newName,
  productId: prodIds.filter((x) => x.length >= 15)[0] || prodIds[0] || '',
  productName: prodIds.length ? aw.products[prodIds[0]] : '',
  awemeIds, awemeNames,
  roi: nums, budget, metric,
  materialsList: matList.list,
  materialsListCount: matList.count,
  origin: { planId, planName, state, awemes: aw.count, chipAwemes: chip, materials: mat.mat },
  note: 'capture.mjs ' + new Date().toISOString()
};
fs.writeFileSync(outFile, JSON.stringify(params, null, 1));
mark('written', outFile);
console.log('SUMMARY ' + JSON.stringify({ planName, newName, roi: nums, budget, state, awemes: aw.count, chip, productId: params.productId, productName: params.productName, metric: metric, mat: mat.mat }));
process.exit(0);
