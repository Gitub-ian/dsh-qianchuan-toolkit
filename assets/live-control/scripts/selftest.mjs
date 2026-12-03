// selftest.mjs —— 纯函数断言，不连浏览器。改 rule 相关代码后先跑它：node selftest.mjs
import { resolveRule, judgeHourly, deliveringAccount, entryLabel, entryFull, groupByAccount, nextNodeTime, accountOf } from './store.mjs'

let pass = 0, fail = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  ok ? pass++ : (fail++, console.log('FAIL', name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want)))
}

/* ---------- 1. resolveRule：三层覆盖 defaults -> account -> target ---------- */
const CFG = {
  version: 1,
  defaults: { hourly: { nodes: [15, 30, 45, 55], roiFloor: 2.4, minCost: 1, budget: 200, controlHours: 0.5, extraRoundAfterEndMinutes: 1 } },
  accounts: [
    { key: 'A', aavid: '1860000000000001', entry: 'uniprom' },
    { key: 'B', aavid: '1860000000000002', entry: 'square', rules: { hourly: { roiFloor: 3, nodes: [10, 40] } } },
  ],
  targets: [
    { id: 'A/abc123', account: 'A', awemeName: '某个抖音号', awemeUniqueId: 'abc123', ads: ['1860000000000003'], enabled: true },
    { id: 'B/def456', account: 'B', awemeName: '另一个抖音号', awemeUniqueId: 'def456', enabled: true },
    { id: 'B/def456#x', account: 'B', awemeName: '另一个抖音号', awemeUniqueId: 'def456', enabled: true, rules: { hourly: { budget: 500, nodes: [20, 50, 5] } } },
  ],
}
const rA = resolveRule(CFG, CFG.targets[0])
eq('resolveRule 默认层', [rA.nodes, rA.roiFloor, rA.budget, rA.controlHours], [[15, 30, 45, 55], 2.4, 200, 0.5])
const rB = resolveRule(CFG, { account: 'B' })
eq('resolveRule 账号层覆盖', [rB.nodes, rB.roiFloor, rB.budget], [[10, 40], 3, 200])
const rT = resolveRule(CFG, CFG.targets[2])
eq('resolveRule 目标层 + 节点排序', [rT.nodes, rT.roiFloor, rT.budget], [[5, 20, 50], 3, 500])
eq('resolveRule 非法节点被过滤', resolveRule(CFG, { account: 'A', rules: { hourly: { nodes: [0, 60, 15, '30'] } } }).nodes, [15, 30])

/* ---------- 2. judgeHourly：自然小时判定 ---------- */
const R = { roiFloor: 2.4, minCost: 200, budget: 200, controlHours: 0.5 }
const H = (rows) => ({ hour: '2026-11-19 09:00', rows })
eq('没花钱 -> no-spend', judgeHourly({}, H([{ cost: 0, gmv: 0, orders: 0 }]), R).reason, 'no-spend')
eq('没数据行 -> no-data', judgeHourly({}, H([]), R).reason, 'no-data')
const pick = (r) => ({ cost: r.cost, gmv: r.gmv, orders: r.orders, roi: r.roi, action: r.action, budget: r.budget, hours: r.hours })
eq('ROI 0.50 且消耗 500 -> 控 200', pick(judgeHourly({}, H([{ cost: 500, gmv: 250, orders: 2 }]), R)),
  { cost: 500, gmv: 250, orders: 2, roi: 0.5, action: 'control', budget: 200, hours: 0.5 })
eq('ROI 恰好 2.4 -> 不控', judgeHourly({}, H([{ cost: 500, gmv: 1200, orders: 4 }]), R).action, 'skip')
eq('ROI 3.40 -> 不控', judgeHourly({}, H([{ cost: 500, gmv: 1700, orders: 5 }]), R).reason.split('：')[0], 'roi-ok')
eq('消耗 150 低于 minCost 200 -> 不控', judgeHourly({}, H([{ cost: 150, gmv: 100, orders: 1 }]), R).reason.split('：')[0], 'below-min-cost')
eq('消耗恰好 200 -> 不控（要严格超过 200）', judgeHourly({}, H([{ cost: 200, gmv: 100, orders: 1 }]), R).reason.split('：')[0], 'below-min-cost')
eq('消耗 200.01 -> 进入 ROI 判定', judgeHourly({}, H([{ cost: 200.01, gmv: 100, orders: 1 }]), R).action, 'control')
eq('多计划汇总成抖音号', pick(judgeHourly({}, H([{ cost: 150, gmv: 150, orders: 1 }, { cost: 150, gmv: 450, orders: 2 }]), R)),
  { cost: 300, gmv: 600, orders: 3, roi: 2, action: 'control', budget: 200, hours: 0.5 })

/* ---------- 2b. 分时段标准 windows（2026-12-02 用户定） ---------- */
const W = { roiFloor: 2.6, minCost: 200, budget: 200, controlHours: 0.5, windows: [
  { from: '17:00', to: '20:00', minCost: 150, roiFloor: 2.6, budget: 120, controlHours: 0.5 },
  { from: '20:00', to: '24:00', minCost: 200, roiFloor: 2.6, budget: 200, controlHours: 0.5 },
] }
const at = (h, m) => new Date(2026, 11, 2, h, m)
const low = H([{ cost: 160, gmv: 160, orders: 1 }])
const jw = judgeHourly({}, low, W, at(17, 30))
eq('17:30 消耗160 ROI1 -> 控 120 / 窗口 17:00-20:00', [jw.action, jw.budget, jw.window], ['control', 120, '17:00-20:00'])
eq('16:59 消耗160 -> 低于基础门槛 200，不控', judgeHourly({}, low, W, at(16, 59)).reason.split('：')[0], 'below-min-cost')
eq('19:59 仍在 17:00-20:00 窗口', judgeHourly({}, low, W, at(19, 59)).window, '17:00-20:00')
eq('20:00 进入 20:00-24:00 窗口，消耗180 低于门槛200 -> 不控', judgeHourly({}, H([{ cost: 180, gmv: 180, orders: 1 }]), W, at(20, 0)).reason.split('：')[0], 'below-min-cost')
const j21 = judgeHourly({}, H([{ cost: 210, gmv: 210, orders: 1 }]), W, at(21, 0))
eq('21:00 消耗210 ROI1 -> 控 200 / 窗口 20:00-24:00', [j21.action, j21.budget, j21.window], ['control', 200, '20:00-24:00'])
eq('23:59 仍在 20:00-24:00 窗口', judgeHourly({}, H([{ cost: 210, gmv: 210, orders: 1 }]), W, at(23, 59)).window, '20:00-24:00')
eq('ROI 恰好 2.6 不控（严格小于才控）', judgeHourly({}, H([{ cost: 210, gmv: 546, orders: 3 }]), W, at(21, 0)).action, 'skip')
eq('窗口外回落基础值（2.6/200/200）', [judgeHourly({}, H([{ cost: 210, gmv: 210, orders: 1 }]), W, at(10, 0)).budget, judgeHourly({}, H([{ cost: 210, gmv: 210, orders: 1 }]), W, at(10, 0)).window], [200, null])
eq('预算跟随目标覆盖值', judgeHourly({}, H([{ cost: 300, gmv: 10, orders: 1 }]), { ...R, budget: 300 }).budget, 300)

/* ---------- 3. deliveringAccount / standby：同名抖音号谁在投 ---------- */
eq('主力无备用 -> null', deliveringAccount(CFG, CFG.targets[0]), null)
const SB = {
  version: 1,
  defaults: CFG.defaults,
  accounts: CFG.accounts,
  targets: [
    { id: 'A/abc123', account: 'A', awemeName: '同一个抖音号', awemeUniqueId: 'abc123', delivery: 'standby', enabled: true },
    { id: 'B/abc123', account: 'B', awemeName: '同一个抖音号', awemeUniqueId: 'abc123', enabled: true },
  ],
}
const d = deliveringAccount(SB, SB.targets[0])
eq('备用账号找到主力', [d.key, d.entry], ['B', 'square'])
eq('主力自己不算替身', deliveringAccount(SB, SB.targets[1]), null)
const off = { ...SB, targets: [SB.targets[0], { ...SB.targets[1], enabled: false }] }
eq('主力停用后不再作替身', deliveringAccount(off, off.targets[0]), null)

/* ---------- 4. entryLabel：全域 / 乘方 ---------- */
eq('entryLabel square', entryLabel('square'), '乘方')
eq('entryLabel uniprom', entryLabel('uniprom'), '全域')
eq('entryLabel 缺省', entryLabel(undefined), '全域')
eq('entryFull square', entryFull('square'), '乘方-推直播')
eq('entryFull uniprom', entryFull('uniprom'), '全域投放-推直播间')

/* ---------- 5. groupByAccount：停用目标不进轮次 ---------- */
const g = groupByAccount({ ...CFG, targets: [...CFG.targets.map((t) => ({ ...t })), { id: 'A/off', account: 'A', awemeUniqueId: 'off', enabled: false }] })
eq('按账号分组', g.map((x) => [x.account.key, x.targets.length]), [['A', 1], ['B', 2]])
eq('accountOf 未知名 -> undefined', accountOf(CFG, 'Z'), undefined)

/* ---------- 6. nextNodeTime：下一个判定节点 ---------- */
const N = [15, 30, 45, 55]
eq('12:00:00 -> 12:15', nextNodeTime(N, new Date('2026-11-19T12:00:00+08:00')).toTimeString().slice(0, 8), '12:15:00')
eq('12:15:00 整点不重复 -> 12:30', nextNodeTime(N, new Date('2026-11-19T12:15:00+08:00')).toTimeString().slice(0, 8), '12:30:00')
eq('12:14:30 -> 12:15', nextNodeTime(N, new Date('2026-11-19T12:14:30+08:00')).toTimeString().slice(0, 8), '12:15:00')
eq('12:56:10 -> 13:15', nextNodeTime(N, new Date('2026-11-19T12:56:10+08:00')).toTimeString().slice(0, 8), '13:15:00')

console.log('\nselftest: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
