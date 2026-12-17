# dsh-qianchuan-toolkit

一个 DSH 技能包，装三个千川技能：

| 技能 | 干什么 |
|---|---|
| `qianchuan-live-control` | 直播盯盘 + 一键控量：在自然小时的 :05/:15/:30/:45/:55 读分时数据（:05 回读上小时定稿值），当前小时消耗**超过 200 元**且净成交 ROI 低于阈值，就给该抖音号提交一键控量（默认 200 元 / 0.5 小时），提交后回读计划日志核对。另带一条**只读**的素材数据巡航（每 :10/:40 读素材当天累计，低效素材汇总通知，见下文）。 |
| `qianchuan-cf-product` | 乘方「推商品」一个技能三件事：① 计划复制（搜原计划 → 抓参数 → 确认 → 删除 → 重建 → 按白名单 / 近 7 天勾素材）；② 补素材（近 N 天新发布素材逐号补进在投计划，顺带全量刷新在投素材库表单）；③ 素材核对（只读快照 + 在投素材库 + 对齐表核查，出三表 xlsx）。 |

两个技能的脚本都在自己的 `assets/*/scripts/` 下，只依赖 Node 18+ 内置模块和一个带调试端口的浏览器。

## 为什么是「账号 × 抖音号」

千川的一键控量挂在**列表行**上，一个抖音号下的所有在投计划会一起被控；同一个抖音号还可能同时挂在两个账号下（一个投全域投放、一个投乘方）。所以清单的主键是 `账号/抖音号`，计划 ID 只用来核对和聚合分时数据。

## 安装

在 DSH profile 目录里：

```bash
npm install dsh-qianchuan-toolkit
```

或在 `cordis.patch.yml` 里加：

```yaml
- insert:
    - id: dsh-qianchuan-toolkit
      name: 'dsh-qianchuan-toolkit'
      config: {}
```


## 上手（live-control）

```bash
# 1) 由你自己启动浏览器（沙箱里起 Chrome 会因为没有 crashpad 权限自杀）
#    Windows：双击 assets/live-control/scripts/start-qc.cmd
#    然后在这个浏览器里登录千川

# 2) 建清单（数据默认放 ~/.qianchuan-cruise，可用 QC_HOME 改）
node assets/live-control/scripts/targets.mjs account-add --key A --aavid <账户ID> --name "<账户名>" --entry uniprom
node assets/live-control/scripts/targets.mjs add --account A --name "<抖音号名>" --uid <uniqueId> --ads <计划ID> --roi 2.4 --budget 200

# 3) 先干跑，看判定与耗时
node assets/live-control/scripts/hourly.mjs --once --dry-run

# 4) 确认没问题再真跑；提交成功会自动读日志核对
node assets/live-control/scripts/hourly.mjs --once

# 5) 常驻（按节点 :05/:15/:30/:45/:55）
node assets/live-control/scripts/hourly.mjs --watch
```

## 默认规则（可被三层覆盖）

| 项 | 默认 |
|---|---|
| 判定节点 | 每小时 :05 / :15 / :30 / :45 / :55（:05 回读上小时定稿值） |
| 判定字段 | 当前小时净成交 ROI |
| 触发 | ROI < 2.40 且本小时已有消耗 |
| 动作 | 一键控量，预算 200 元 |
| 时长 | 0.5 小时（平台固定，不可改） |
| 控量中 | 轮空并记结束时间，结束后 +1 分钟加插一轮 |
| 人为限流 | 无（同小时可重复控，平台本身不允许叠加） |

覆盖顺序：`defaults.hourly` → `accounts[].rules.hourly` → `targets[].rules.hourly`，字段 `nodes / roiFloor / minCost / budget / controlHours`。

## 通知（可选，默认不打扰）

默认只写本地 `notifications.jsonl`。要收推送就在 `<数据目录>/notify.json` 里配通道（企业微信、飞书、钉钉、Server酱、PushPlus、Bark、QQ 官方机器人、OneBot），示例见 `docs/notify.sample.json`。

只有异常才推：提交失败、日志核对不一致、账号/页面多次失败、读数据失败、同名抖音号跨账号歧义。**控量成功、轮空、未开播、ROI 达标都不打扰。** 自检：`node assets/live-control/scripts/notify.mjs --test`。

素材数据巡航另有独立事件 `material`：命中低效素材才推一条汇总，0 命中静默。

## 素材数据巡航（只读支线）

控量之外，`qianchuan-live-control` 还带一条只读巡检：每 **:10 / :40** 打开计划「详情 → 素材 → 视频」，按「整体消耗」倒序读**当天累计**前 10 条，把**投放中**且明显亏钱的素材汇总推一条通知（企业微信 + QQ），附整页截图。**不控量、不暂停、不改任何计划。**

| 条件（严格大于 / 严格小于） | 结论 |
|---|---|
| 整体消耗 **> 100 元** 且 1小时净成交ROI **< 1.50** | 低效 |
| 整体消耗 **> 80 元** 且 1小时净成交ROI **= 0.00** | 低效 |

- 只看「投放中」，追投与否都算；0 命中不推；**不做事重去重**，仍超线就每 30 分钟再推；
- 排序先自检（读到的消耗必须严格降序，否则点表头重排并复核），错序不判定；
- 视口临时拉宽到 3200×1000 整屏截图，10 行素材全列可见，落 `<数据目录>/shots/`；
- 由 `daily-supervisor.mjs` 拉起、`watchdog.mjs` 查心跳自愈；`run-state.json` 暂停时不复活、不通知。

```bash
node assets/live-control/scripts/material-watch.mjs --once --dry-run        # 只读跑一轮
node assets/live-control/scripts/material-watch.mjs --once --dry-run --demo # 演练通知格式与截图
node assets/live-control/scripts/material-watch.mjs                          # 常驻 :10 / :40
```

规则可在 `targets.json` 的 `defaults.material` 覆盖：`nodes / costPoor / roiPoor / costZero`。

## 目录

```
lib/index.js                注册两个技能
assets/live-control/        SKILL.md + scripts/ + references/ + config.rules.json
assets/cf-product/          SKILL.md + references/ + scripts/（计划复制 / 补素材 / 素材核对）
locale/                     插件市场文案
docs/DETAIL.md              插件详情
docs/notify.sample.json     通知配置示例
```

数据与日志都在数据目录（`~/.qianchuan-cruise` 或 `QC_HOME`），插件目录里不写任何运行产物。

## 边界

- 只操作你有权限的千川账户；脚本不绕过任何平台限制，不伪造请求签名。
- 所有提交动作都留痕（`actions.jsonl` + 计划日志回读），不确定时只告警不重试——重试会变成两条控量。
- 控量是「接下来 0.5 小时的消耗封顶」，不是暂停；封顶用完自然停。

## 许可

MIT

## 每日窗口与开机自启（可选）

`assets/live-control/scripts/daily-supervisor.mjs` 负责「每天 07:00 开始、次日 01:00 收工」的循环：

```
QC_HOME="<数据目录>" node assets/live-control/scripts/daily-supervisor.mjs            # 常驻守夜
QC_HOME="<数据目录>" node assets/live-control/scripts/daily-supervisor.mjs --plan     # 只看当前是否在窗口内
node assets/live-control/scripts/daily-supervisor.mjs --start 08:00 --end 23:30       # 自定义窗口
```

守夜同时负责拉起并看护**素材数据巡航**（`material-watch.mjs`）：窗口内死了自动重启，暂停期间不拉。

开机自启模板在 `assets/live-control/autostart/`：`qc-cruise-autostart.vbs`（登录后确保调试 Chrome 再起守夜，需 `QC_BASE` 指向本包目录）、`start-cruise.cmd`、`stop-cruise.cmd`（先杀守夜再杀巡航）。详见该目录 README。
