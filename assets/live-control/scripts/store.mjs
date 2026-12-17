// store.mjs —— 配置与清单存储层（产品化）
// 数据目录：QC_HOME > ~/.qianchuan-cruise；首次运行从插件自带 config.rules.json 生成一份 targets.json
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ASSETS = path.resolve(HERE, '..')

export function homeDir() {
  const env = process.env.QC_HOME
  const dir = env && env.trim() ? path.resolve(env.trim()) : path.join(os.homedir(), '.qianchuan-cruise')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export const paths = () => {
  const home = homeDir()
  return {
    home,
    targets: path.join(home, 'targets.json'),
    notify: path.join(home, 'notify.json'),
    rounds: path.join(home, 'rounds.jsonl'),
    errors: path.join(home, 'errors.jsonl'),
    actions: path.join(home, 'actions.jsonl'),
    adMap: path.join(home, 'ad-map.json'),
    pending: path.join(home, 'pending-notify.jsonl'),
  }
}

const DEFAULT_HOURLY = { nodes: [5, 15, 30, 45, 55], roiFloor: 2.4, minCost: 200, budget: 200, controlHours: 0.5, extraRoundAfterEndMinutes: 1 }

function readJson(p, dflt) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch (e) { return dflt }
}
function writeJson(p, v) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n') }

function seedFromLegacy() {
  const legacy = readJson(path.join(PLUGIN_ASSETS, 'config.rules.json'), {})
  const h = legacy.hourly || {}
  const hourly = {
    ...DEFAULT_HOURLY,
    ...(Array.isArray(h.nodes) && h.nodes.length ? { nodes: h.nodes.map(Number) } : {}),
    ...(h.judge && h.judge.value !== undefined ? { roiFloor: Number(h.judge.value) } : {}),
    ...(h.control && h.control.budget !== undefined ? { budget: Number(h.control.budget) } : {}),
    ...(h.minCost !== undefined ? { minCost: Number(h.minCost) } : {}),
    ...(h.controlHoursFixed !== undefined ? { controlHours: Number(h.controlHoursFixed) } : {}),
    ...(h.extraRoundAfterEndMinutes !== undefined ? { extraRoundAfterEndMinutes: Number(h.extraRoundAfterEndMinutes) } : {}),
  }
  const accounts = (legacy.accounts || []).map((a) => ({ key: a.key, aavid: String(a.aavid), name: a.label || a.name || a.key, entry: a.entry || 'uniprom' }))
  const targets = []
  for (const a of legacy.accounts || []) {
    if (!a.aweme) continue
    targets.push({
      id: a.key + '/' + (a.awemeUniqueId || a.aweme),
      account: a.key,
      awemeName: a.aweme,
      awemeUniqueId: a.awemeUniqueId || null,
      ads: a.ads || [],
      rules: {},
      enabled: true,
    })
  }
  return { version: 1, defaults: { hourly }, accounts, targets }
}

export function loadTargets({ init = true } = {}) {
  const p = paths().targets
  let t = readJson(p, null)
  if (!t && init) { t = seedFromLegacy(); writeJson(p, t) }
  if (!t) t = { version: 1, accounts: [], targets: [], defaults: { hourly: { ...DEFAULT_HOURLY } } }
  t.defaults = t.defaults || {}
  t.defaults.hourly = { ...DEFAULT_HOURLY, ...(t.defaults.hourly || {}) }
  t.accounts = t.accounts || []
  t.targets = t.targets || []
  return t
}

export function saveTargets(t) { writeJson(paths().targets, t) }

/** 三层覆盖：defaults.hourly → account.rules.hourly → target.rules.hourly */
export function resolveRule(cfg, target) {
  const acct = (cfg.accounts || []).find((a) => a.key === target.account) || {}
  const base = cfg.defaults.hourly
  const merged = { ...base, ...((acct.rules && acct.rules.hourly) || {}), ...((target.rules && target.rules.hourly) || {}) }
  merged.nodes = (merged.nodes || []).map(Number).filter((n) => n >= 1 && n <= 59).sort((a, b) => a - b)
  merged.roiFloor = Number(merged.roiFloor)
  merged.minCost = Number(merged.minCost)
  merged.budget = Number(merged.budget)
  // 分时段标准：windows = [{ from:'17:00', to:'20:00', minCost:150, roiFloor:2.6, budget:120 }]
  // 落在哪个窗口就用哪个窗口的阈值；都不在就用上面的基础值。时间段左闭右开，to 允许 '24:00'。
  merged.windows = (Array.isArray(merged.windows) ? merged.windows : []).map((w) => ({
    from: String(w.from || '').trim(),
    to: String(w.to || '').trim(),
    minCost: Number(w.minCost !== undefined ? w.minCost : merged.minCost),
    roiFloor: Number(w.roiFloor !== undefined ? w.roiFloor : merged.roiFloor),
    budget: Number(w.budget !== undefined ? w.budget : merged.budget),
    controlHours: Number(w.controlHours !== undefined ? w.controlHours : merged.controlHours),
  })).filter((w) => /^\d{1,2}:\d{2}$/.test(w.from) && /^\d{1,2}:\d{2}$/.test(w.to))
  return merged
}

function minutesOf(hhmm) {
  const m = String(hhmm).match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

/** 取出当前时刻生效的标准（分时段），返回 { minCost, roiFloor, budget, controlHours, window } */
export function activeWindow(rule, now = new Date()) {
  const base = { minCost: rule.minCost, roiFloor: rule.roiFloor, budget: rule.budget, controlHours: rule.controlHours, window: null }
  const list = Array.isArray(rule.windows) ? rule.windows : []
  if (!list.length) return base
  const cur = now.getHours() * 60 + now.getMinutes()
  for (const w of list) {
    const a = minutesOf(w.from)
    let b = minutesOf(w.to)
    if (a == null || b == null) continue
    if (b === 0 && w.to === '24:00') b = 1440
    const hit = a < b ? (cur >= a && cur < b) : (cur >= a || cur < b)
    if (hit) return { minCost: w.minCost, roiFloor: w.roiFloor, budget: w.budget, controlHours: w.controlHours, window: w.from + '-' + w.to }
  }
  return base
}

export function accountOf(cfg, key) { return (cfg.accounts || []).find((a) => a.key === key) }

/** 投放产品线的中文短名：uniprom=全域投放，square=乘方（推直播） */
export function entryLabel(entry) {
  return entry === 'square' ? '乘方' : '全域'
}
export function entryFull(entry) {
  return entry === 'square' ? '乘方-推直播' : '全域投放-推直播间'
}

/** 该抖音号在别的账号里作为主力投放的账号 key（人工指定），没有则 null */
export function deliveringAccount(cfg, target) {
  const uid = target.awemeUniqueId || target.awemeName
  const other = (cfg.targets || []).find((t) => t !== target && t.enabled !== false && (t.awemeUniqueId || t.awemeName) === uid && t.delivery !== 'standby')
  if (!other) return null
  const acct = accountOf(cfg, other.account) || {}
  return { key: other.account, target: other, entry: acct.entry || 'uniprom' }
}

/** 按账号分组：一个账号只切一次页 */
export function groupByAccount(cfg) {
  const out = new Map()
  for (const t of cfg.targets || []) {
    if (t.enabled === false) continue
    const acct = accountOf(cfg, t.account)
    if (!acct) continue
    if (!out.has(acct.key)) out.set(acct.key, { account: acct, targets: [] })
    out.get(acct.key).targets.push(t)
  }
  return [...out.values()]
}

export function appendJsonl(file, obj) {
  // 埋点写失败不能打断巡航：只告警，不抛出
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, JSON.stringify(obj) + '\n')
  } catch (e) {
    console.error('埋点写入失败（已忽略）：' + file + ' — ' + e.message)
  }
}

/** 判定：一个抖音号当前小时的聚合 */
export function judgeHourly(target, hour, rule, now = new Date()) {
  if (!hour || !hour.rows || !hour.rows.length) return { action: 'skip', reason: 'no-data' }
  const rows = hour.rows
  const cost = rows.reduce((s, r) => s + Number(r.cost || 0), 0)
  const gmv = rows.reduce((s, r) => s + Number(r.gmv || 0), 0)
  const orders = rows.reduce((s, r) => s + Number(r.orders || 0), 0)
  const roi = cost > 0 ? gmv / cost : 0
  const base = { cost: round2(cost), gmv: round2(gmv), orders, roi: round2(roi) }
  if (cost <= 0) return { ...base, action: 'skip', reason: 'no-spend' }
  const eff = activeWindow(rule, now)
  const meta = { window: eff.window, eff: { roiFloor: eff.roiFloor, minCost: eff.minCost, budget: eff.budget } }
  const at = eff.window ? '（窗口 ' + eff.window + '）' : ''
  // 小时消耗必须「超过」minCost 才做 ROI 判定（等于不算，避免边界抖动）
  if (cost <= eff.minCost) return { ...base, ...meta, action: 'skip', reason: 'below-min-cost：消耗 ' + round2(cost) + ' ≤ 门槛 ' + eff.minCost + at }
  if (roi < eff.roiFloor) return { ...base, ...meta, action: 'control', budget: eff.budget, hours: eff.controlHours }
  return { ...base, ...meta, action: 'skip', reason: 'roi-ok：ROI ' + round2(roi) + ' ≥ ' + eff.roiFloor + at }
}

function round2(n) { return Math.round(n * 100) / 100 }

export function nextNodeTime(nodes, from = new Date()) {
  const list = (nodes && nodes.length ? nodes : [5, 15, 30, 45, 55]).map(Number).filter((n) => n >= 0 && n <= 59).sort((a, b) => a - b)
  const base = new Date(from.getTime()); base.setSeconds(0, 0)
  for (let add = 0; add <= 60; add++) {
    const t = new Date(base.getTime() + add * 60_000)
    if (list.includes(t.getMinutes()) && t.getTime() > from.getTime()) return t
  }
  return null
}
