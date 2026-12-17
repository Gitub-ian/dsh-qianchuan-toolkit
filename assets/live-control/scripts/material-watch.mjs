#!/usr/bin/env node
/* 素材数据巡航（只读）
 * 每 :10 / :40 打开目标计划的「详情 → 素材 → 视频」，按整体消耗倒序读前 10 条，
 * 用「当天投放累计」的整体消耗 + 1小时净成交ROI 判定低效素材，命中就汇总推一条通知。
 *
 * 判定（用户 2026-12-16 定，严格大于/小于）：
 *   ① 消耗 > 100 元 且 1小时净成交ROI < 1.5
 *   ② 消耗 > 80 元  且 1小时净成交ROI = 0
 * 只看投放中（追投与否都算）；不做事重去重，每轮仍在投且超线就推。
 *
 * 用法：
 *   node material-watch.mjs                 # 常驻，按节点跑
 *   node material-watch.mjs --once          # 立刻跑一轮
 *   node material-watch.mjs --once --dry-run# 只读演练：打印不推送
 */
import fs from 'node:fs'
import path from 'node:path'
import { sleep, connect } from './cdp-lib.mjs'
import { expr } from './expr-util.mjs'
import { ensureTabFor, detailUrl } from './account-lib.mjs'
import { loadTargets, paths, groupByAccount, appendJsonl } from './store.mjs'
import { readState } from './runstate.mjs'
import { notify } from './notify.mjs'

const P = paths()
const SHOTS = path.join(P.home, 'shots')
const HAS = (k) => process.argv.includes('--' + k)
const ONCE = HAS('once')
const DRY = HAS('dry-run')
const DEMO = HAS('demo')   // 演练：把前 2 条当作命中，用来看通知格式与截图（必须配 --dry-run）
const log = (s) => console.log('[' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '] ' + s)

const DEF = { nodes: [10, 40], costPoor: 100, roiPoor: 1.5, costZero: 80 }
const rule = (cfg) => Object.assign({}, DEF, (cfg.defaults && cfg.defaults.material) || {})
const today = () => new Date().toLocaleDateString('sv-SE')   // YYYY-MM-DD（本地时区）

// —— 与控量轮错开：心跳里的下一轮若在 2 分钟内，先让路 ——
async function yieldToCruise(maxWaitMs = 180000) {
  const t0 = Date.now()
  while (Date.now() - t0 < maxWaitMs) {
    let hb = null
    try { hb = JSON.parse(fs.readFileSync(path.join(P.home, 'heartbeat.json'), 'utf8')) } catch (e) { return 0 }
    const next = hb && hb.nextRound ? new Date(hb.nextRound).getTime() : 0
    if (!next || next - Date.now() > 120000) return Date.now() - t0
    log('控量轮在 ' + Math.round((next - Date.now()) / 1000) + ' 秒后开始，先让路')
    await sleep(Math.max(5000, next - Date.now() + 90000))
  }
  return Date.now() - t0
}

// —— 截图：滚到表头，整页 10 条尽量拍全；一张不够就补拍第二张 ——
async function shotTable(page, base) {
  // 表格横向放不下时，右半截（消耗/ROI）在滚动容器里、截不到。
  // 办法：临时把视口拉宽到 3200（Emulation），让整行铺开，滚到表头再整屏截图，最后还原视口。
  fs.mkdirSync(path.dirname(base), { recursive: true })
  let widened = false
  try {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 3200, height: 1000, deviceScaleFactor: 1, mobile: false })
    widened = true
    await sleep(900)
    await page.eval("(() => { const heads = Array.from(document.querySelectorAll('thead')); if (heads[0]) window.scrollTo(0, Math.max(0, heads[0].getBoundingClientRect().top + window.scrollY - 150)) })()")
    await sleep(500)
    const r = await page.send('Page.captureScreenshot', { format: 'png' }, 30000)
    fs.writeFileSync(base, Buffer.from(r.data, 'base64'))
    return [base]
  } finally {
    if (widened) await page.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
    await sleep(200)
  }
}

function judge(rows, rl) {
  const hit = []
  for (const r of rows) {
    const st = String(r.status || '')
    if (st && st.indexOf('投放中') < 0) continue          // 只看投放中
    const c = Number(r.cost) || 0
    const roi = Number(r.roi) || 0
    if (c > rl.costPoor && roi < rl.roiPoor) { hit.push(Object.assign({}, r, { why: '消耗>' + rl.costPoor + ' 且 ROI<' + rl.roiPoor })); continue }
    if (c > rl.costZero && roi === 0) { hit.push(Object.assign({}, r, { why: '消耗>' + rl.costZero + ' 且 ROI=0' })) }
  }
  return hit
}

async function scanTarget(page, acct, target, rl) {
  const adId = String((target.ads || [])[0] || '')
  if (!adId) return { ok: false, reason: 'no-ads：清单里没有该抖音号的计划 ID' }
  const url = detailUrl(acct, adId) + '&uniVideoTab=2&dr=' + today() + ',' + today()
  await page.send('Page.navigate', { url })
  let scan = null
  for (let i = 0; i < 3; i++) {
    await sleep(i === 0 ? 2000 : 3000)
    try { scan = JSON.parse(await page.eval(expr('material-scan.js'), 40000)) } catch (e) { scan = { ok: false, reason: 'eval 失败: ' + e.message } }
    if (scan && scan.ok) break
  }
  return Object.assign({ adId, url }, scan || { ok: false, reason: 'scan 无返回' })
}

// —— 跑一轮：每个账号一个标签页，每个目标计划一次扫描 ——
async function runOnce({ dry = false } = {}) {
  const cfg = loadTargets()
  const rl = rule(cfg)
  const groups = groupByAccount(cfg)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const res = { at: new Date().toISOString(), dry, accounts: [], hits: 0, errors: 0 }
  for (const g of groups) {
    const acct = g.acct || g.account
    const targets = (g.targets || []).filter((t) => t.enabled !== false)
    if (!targets.length) continue
    let page = null
    for (const target of targets) {
      try {
        if (!page) {
          page = await connect('jinritemai', { autoDialog: true })
          await ensureTabFor(acct, (s) => log('  ' + s))
        }
        log('扫描 ' + target.id + '（' + acct.name + ' / 计划 ' + ((target.ads || [])[0] || '?') + '）')
        const scan = await scanTarget(page, acct, target, rl)
        if (!scan.ok) {
          res.errors++
          log('  ✗ ' + (scan.reason || 'scan 失败'))
          res.accounts.push({ account: acct.key, target: target.id, ok: false, reason: scan.reason })
          continue
        }
        const hits = (DEMO && DRY)
          ? scan.rows.filter((r) => r.cost > 0).slice(0, 2).map((r) => Object.assign({}, r, { why: '演练' }))
          : judge(scan.rows, rl)
        log('  读到 ' + scan.rows.length + ' 条（倒序 ' + (scan.desc ? '已校验' : '未确认') + '），消耗→ ' + scan.rows.slice(0, 4).map((r) => r.cost.toFixed(2) + '/' + r.roi.toFixed(2)).join('、'))
        let shots = []
        if (hits.length) {
          shots = await shotTable(page, path.join(SHOTS, stamp + '-' + String(target.awemeUniqueId || target.id).replace(/[\\/:*?"<>|]/g, '_') + '-material.png')).catch(() => [])
        }
        res.accounts.push({ account: acct.key, target: target.id, ok: true, rows: scan.rows.length, hits: hits.length, shots })
        res.hits += hits.length
        appendJsonl(path.join(P.home, 'material.jsonl'), { at: res.at, account: acct.key, target: target.id, adId: scan.adId, rows: scan.rows, hits: hits.map((h) => ({ name: h.name, id: h.id, cost: h.cost, roi: h.roi, why: h.why })) })
        if (hits.length) {
          const lines = [
            '账号：' + acct.name,
            '计划：' + scan.adId + '（' + target.awemeName + '）',
            '口径：当天投放累计（整体消耗 / 1小时净成交ROI），按整体消耗倒序前 ' + scan.rows.length + ' 条',
            '投放中存在 ' + hits.length + ' 条低效素材：',
            ...hits.map((h) => '· ' + h.name + '｜消耗 ' + h.cost.toFixed(2) + ' 元｜1小时净成交ROI ' + h.roi.toFixed(2)),
            shots.length ? '截图：' + shots.join('  ') : '',
          ].filter(Boolean)
          const title = '⚠️【素材巡航】' + acct.key + ' 发现 ' + hits.length + ' 条低效素材'
          if (dry) { log('  [dry-run] 命中 ' + hits.length + ' 条，不推送：\n    ' + lines.join('\n    ')) }
          else {
            await notify({ dir: P.home, title, text: lines.join('\n'), level: 'warn', event: 'material', say: (s) => log('    notify: ' + s) }).catch((e) => log('    notify 失败: ' + e.message))
          }
        } else { log('  无命中（0 条超线），不推送') }
      } catch (e) {
        res.errors++
        log('  ✗ ' + target.id + ' 出错：' + e.message)
        res.accounts.push({ account: acct.key, target: target.id, ok: false, reason: e.message })
      }
    }
    if (page) page.close()
  }
  fs.writeFileSync(path.join(P.home, 'material-heartbeat.json'), JSON.stringify({ ts: res.at, last: 'once', hits: res.hits, errors: res.errors }, null, 2))
  // 连续 3 轮全错才告警一次
  let st = {}
  try { st = JSON.parse(fs.readFileSync(path.join(P.home, 'material-state.json'), 'utf8')) } catch (e) {}
  const allBad = res.accounts.length > 0 && res.accounts.every((a) => !a.ok)
  st.errorStreak = allBad ? (st.errorStreak || 0) + 1 : 0
  if (st.errorStreak >= 3 && !st.alerted) {
    st.alerted = true
    if (!dry) await notify({ dir: P.home, title: '⚠️【素材巡航】连续 3 轮读不到素材表', text: '素材页连续 ' + st.errorStreak + ' 轮扫描失败，最后一次：' + (res.accounts.map((a) => a.reason).join('；') || '未知'), level: 'error', event: 'material-error', say: (s) => log('    notify: ' + s) }).catch(() => {})
  }
  if (!allBad) st.alerted = false
  fs.writeFileSync(path.join(P.home, 'material-state.json'), JSON.stringify(st, null, 2))
  log('本轮结束：命中 ' + res.hits + ' 条，异常 ' + res.errors + ' 处')
  return res
}

// —— 调度：每小时 :10 / :40 ——
function nextAt(now, nodes) {
  const cands = []
  for (let d = 0; d <= 1; d++) {
    for (let h = 0; h < 24; h++) {
      for (const m of nodes) {
        const x = new Date(now); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0)
        if (x.getTime() > now.getTime() + 4000) cands.push(x)
      }
    }
  }
  cands.sort((a, b) => a - b)
  return cands[0]
}

// 单实例：常驻模式写 material.pid，已有实例在跑就不再起第二个（--once 不写，避免抢锁）
function lockPid() {
  if (ONCE) return
  const f = path.join(P.home, 'material.pid')
  try {
    const old = Number(String(fs.readFileSync(f, 'utf8')).trim())
    if (old && old !== process.pid) {
      try { process.kill(old, 0); console.error('已有素材巡航在跑（pid ' + old + '），本次退出'); process.exit(4) } catch (e) { if (e.code === 'EPERM') { console.error('已有素材巡航在跑（pid ' + old + '），本次退出'); process.exit(4) } }
    }
  } catch (e) { /* 无锁文件 */ }
  try { fs.mkdirSync(P.home, { recursive: true }); fs.writeFileSync(f, String(process.pid)) } catch (e) {}
  process.on('exit', () => { try { if (String(fs.readFileSync(f, 'utf8')).trim() === String(process.pid)) fs.unlinkSync(f) } catch (e) {} })
}

async function main() {
  lockPid()
  const cfg = loadTargets()
  const rl = rule(cfg)
  log('素材巡航启动：节点 ' + rl.nodes.map((m) => ':' + String(m).padStart(2, '0')).join('/') + '，规则 消耗>' + rl.costPoor + '&ROI<' + rl.roiPoor + '；消耗>' + rl.costZero + '&ROI=0' + (DRY ? '（dry-run）' : ''))
  if (ONCE) { await runOnce({ dry: DRY }); process.exit(0) }
  while (true) {
    const st = readState(P.home)
    if (st.mode !== 'running') { log('巡航状态=' + st.mode + '，素材巡航退出'); return }
    const t = nextAt(new Date(), rl.nodes)
    log('下一轮 ' + t.toLocaleString('zh-CN', { hour12: false }))
    fs.writeFileSync(path.join(P.home, 'material-heartbeat.json'), JSON.stringify({ ts: new Date().toISOString(), nextRound: t.toISOString() }, null, 2))
    while (Date.now() < t.getTime()) {
      const s2 = readState(P.home)
      if (s2.mode !== 'running') { log('巡航状态=' + s2.mode + '，素材巡航退出'); return }
      await sleep(Math.min(20000, t.getTime() - Date.now()))
    }
    await yieldToCruise()
    await runOnce({ dry: DRY }).catch((e) => log('本轮异常：' + e.message))
  }
}

main().catch((e) => { log('致命错误：' + e.message); process.exit(1) })
