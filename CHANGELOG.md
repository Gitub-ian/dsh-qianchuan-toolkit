# 更新日志

## 1.1.69

- **定点补素材改为「计划级执行 + 末轮统一重试」，去掉加号后的 90 秒同步等待（用户 2026-12-18 m26897 拍板）**。用户原话：「加号后素材就会有，有就是有，没有就是没有，没成功的最后统一重试」。旧行为：每加完一批号要等 `QC_SYNC_WAIT` 90 秒；同一计划会被拆成多组反复进出；素材未就绪直接判死、不重试。
  - **执行单位＝计划**：`align-add.mjs queue` 新增计划级队列 `align/apply-queue-plan.tsv`（`plan / aavid / name / accts / addAccts / rows`，`--plan-out=` 可覆盖），明细 `align/apply-queue.tsv` 保持不变供 `record`/`back`；`--limit` 现在限「计划数」；`--cmds` 改为按计划打印（gate → edit-plan `--names="A,B"` → newmat `--acct="A,B,C"` → 每号 record）。
  - `align-add-apply.ps1` 重写为计划级：读计划级队列 → 台账 `qc/apply/added-<aavid>.tsv` 过滤已加号 → 有未加的才 `edit-plan run --names="A,B"`（判据 `save-done ok=true`）→ **不等同步**直接 `newmat apply --plan --acct="A,B,C" --force` → 逐号 `record`；任一非 `done` 该计划记 not-done。日志 `newmat/align-run-<计划>-p<轮>.log`、`newmat/addnum-<计划>-p<轮>.log`。
  - **末轮统一重试**：pass1 全部计划 → `qc/apply/apply-fail-p1.tsv` → pass2 原样重试 → pass3 `reopen-tab.cjs` 后重试 → 仍失败 `APPLY-FAIL` exit 2。**素材未就绪（nomat）现在也进重试**（1.1.68 是不重试）。
  - `align-add.mjs record` 两处判据修正：① 一次 newmat 跑多号时日志有多段，新增 `sliceAcctLog()` 只解析自己那段（按 `ACCT-FILTER want=<号>` 分段，原来取整份第一个 `ACCT-READ/ACCT-SEL`，同计划多号会串号、他号 `found=0` 还会误判「待核」）；② 刚提交完素材库快照可能没落盘（`clicked>0` 却复核不到），改为最多重读 3 次 × 2 秒（`RECORD-REREAD k old -> new`），修 12-18 run11「土豆不吐皮🥔686 已勾上却被判失败」。
  - `align-add-apply.sh` 同步镜像同一逻辑（仅供有 bash 的机器）。
  - 文档：手册 6.4 第 3 步、7.1、7.4、6.5 说明；`references/08-定点补素材.md` 第 4 节与状态表；`package.json` 1.1.69。
  - 验证：`node --check align-add.mjs` rc=0；PS 解析器 `PARSE-ERR=0`；切片单测 7 项全过（`TEST-SLICE fail=0`，甲/乙/丙三段互不串）。
## 1.1.68

- **定点补素材执行器（用户 2026-12-18 拍板 B + 两态 + 重载重搜）**：`align-add.mjs queue` 判定出「唯一确定加号目标」的行（note 含「自动加号」或「需先编辑计划加号」），原来只被标成「待补」，**从来没有谁真去加号**——12-18 下午 6 组因此每个都 `WAIT-DRAWER`/`ACCT-FILTER found=0` 空转。现在：
  - `align-add.mjs queue` 队列 TSV 增第 6 列 `needAdd`（1=需先加号）；`--cmds` 对这些行多打印一条 `edit-plan.mjs run <aavid> <计划ID> --names="<号>"`。
  - 新增 `scripts/align-add-apply.ps1`（Windows 执行器，替代不可用的 .sh）：逐组 `edit-plan run`（判据 `save-done ok=true`）→ 等 `QC_SYNC_WAIT`（默认 90s，等素材同步）→ `newmat apply --plan --acct --force` → `record`。**两态**：成功→下一条；失败→记录并继续，全批跑完只重试失败组（pass2 原样、pass3 `reopen-tab.cjs` 只重试该条，仍失败 `APPLY-FAIL`）。
  - `align-add.mjs record` 新增 `RECORD-CODE done|nomat|fail`（ASCII，供 .ps1 判定）；`nomat`（cards=0 素材未就绪）不重试，只回表标记。
  - `scripts/align-add-apply.sh` 同步重写（同两态 + 三轮重试 + needAdd 列 + `RECORD-CODE`），仅供有 bash 的机器。
  - `newmat.mjs` 搜索：两次 `SEARCH-MISS` 后先 `reloadList()` 重搜一次（`SEARCH-RELOAD` / `SEARCH-RELOAD-OK`），仍 miss 才 `SEARCH-MISS-FINAL` + PLAN-ERR——减少「标签页一脏就整批失败」。
  - 文档：手册 6.4 第 3 步改为执行器命令（保留 `queue --cmds` 排查用）、7.1 增「执行器自动加号」、7.2 note、7.4 改为执行器 3 轮重试、12.4 命令表增执行器行、故障速查 `SPAWN-FAIL` 行；`SKILL.md` 命令块与执行规则；`references/08-定点补素材.md` 第 4 节；`cmdtable.mjs` 本机替代表改指向 `.ps1`。
- 验证：`node --check newmat.mjs / align-add.mjs / cmdtable.mjs` rc=0，PS 解析器 `PS-OK`；`queue --cmds` 实测「CMDS 共 8 组（其中需先加号 1 组）」且输出 `edit-plan.mjs run … --names="团团77"`；队列第 6 列 `1` 只出现在团团77 组。
## 1.1.66

- `scripts/batch-copy.mjs`（新增，用户 2026-12-18 12:02「现在做」）：`batch-copy.sh` 的 **node 版**——本机 Windows 没有 bash，`.sh` 整条跑不了。参数、退出码、状态目录、日志行与原脚本一一对应：capture → confirm → delete → all（素材仍按默认白名单），常规模式出确认图后 exit 10 等用户回「确认删除」，`--approved=TOKEN` 续跑当前这条，`--auto` 免确认并逐条推 QQ/企业微信，`--dry` 只 capture 验队列；`failed.txt` / `.done` / `.token` / `results.tsv` 格式不变。
- 与 shell 版只有两处差别：子进程用 `process.execPath`（不再需要 find_node），队列用 `fs.readFileSync` 整读（不存在 1.1.23 那个「node 子进程吃掉 stdin、批量只跑 1 条」的坑）。
- `cmdtable.mjs`「本机替代」表 batch-copy.sh 那行改成直接给 `node scripts/batch-copy.mjs` 用法；手册 3.6 / 12.1、`SKILL.md` 两处命令模板从 `bash` 改 `node`。
- 验证：`node --check` rc=0；`--dry` 实跑一条在投计划（capture 出 SUMMARY、状态目录生成、不删不建）。
## 1.1.65

- **C 路线落地（用户 2026-12-18 拍板：不写嵌套调度器、不装 bash，改「文档 + 逐条命令」）**。原因：本机 Windows 无 bash（`Get-Command bash` 为空，Git/System32/msys64 路径均不存在），`flow.sh`（288 行）与 `align-add-apply.sh`（29 行）两个调度薄壳整条不可用；底层 node 脚本全部正常。
- `scripts/heartbeat.mjs`（新增，替代 `heartbeat.sh`）：同功能 node 版——每 N 秒打 `HEARTBEAT size= idle=`，日志超过间隔没增长打 `HEARTBEAT-STALE`；常驻循环，任务结束 kill。
- `align-add.mjs queue --cmds`（新增）：只**打印**这一批要跑的 3 条命令（`gate` / `newmat apply --plan --acct --force` / `record`），不执行、不起子进程、零授权；原有 `QUEUE-JSON` 行与 5 列 TSV 格式不变（`align-add-apply.sh:15/:18` 仍可解析）。
- `align-add.mjs gate --step=report|queue|apply|record|back`（新增，步骤闸门）：每步执行前校验上一步产物（判定 JSON / 执行清单 / 状态文件），缺失或为空 → `GATE-FAIL …（R-GATE-MISSING）` exit 5，防「漏 record/back → 回传表空」。
- `newmat.mjs`：点名 `--plan=` 但**没带** `--acct=` 时，先读本轮未完成清单 `newmat/partial-<aavid>.json`，只补上次没补上的号（`ACCT-FROM-PARTIAL`）；清单里没记到具体号或没有清单 → 按全量号扫，并先打 `ACCT-SCAN-ALL … 无号表，本次全扫`（用户 2026-12-18：号表只来自本轮记录，不许去素材库反推；素材库只用于补完复核 `sel`）。
- 文档 7 处 `bash` 命令模板改 `node` 逐条：手册 `:704-705`、`:712-716`（6.5 标题标注「仅限有 bash」）、`:1020`、`:1023`、`:1037`；`SKILL.md:599/:601/:608`；`references/08-定点补素材.md:56-58`。
- 验证：`node --check` 三个脚本；`queue --cmds` 打印清单；`gate` 缺产物 exit 5；`cmdtable.mjs` 重生成命令表。
## 1.1.64

- `newmat.mjs`：**断点只记「真补完」+ 点名不受断点限制 + 本轮末尾定向重补**（用户 2026-12-18 批准）。
  - 原来只要计划跑完就写 `state-<aavid>.json` 的 done（哪怕有卡点不动、被 195 截断），下次一律 `SKIP`；手册又让「单条失败用 `--plan` 重试」，两条互斥，手动重试永远空转（这个坑从 1.0.35 就在，`flow.sh` 内部一直用 `--force` 绕开）。
  - 现在：`done` 只在「号全读过 + 候选全勾上 + 没被 `SUBMIT_AT` 截断 + 提交成功」时写；否则打 `PARTIAL <id> reasons=cap|failed|tab|short|noselect` 并进本轮重补清单。
  - `--plan=` 显式点名时不断点跳过（`!ONE` 才 `SKIP`）；手动重试不再需要 `--force`。
  - 整轮跑完自动对 `PARTIAL` 清单做**定向重补，最多 2 遍**（`RETRY-PASS/OK/PARTIAL/STUCK`），每遍只跑清单里的计划 × 失败号（新增 `scanPlan(plan, onlyAccts)` + `ACCT-FILTER-PARTIAL`），一遍零进展即退出；2 遍后仍不行打 `PARTIAL-NEED` + 写 `newmat/partial-<aavid>.json`，报用户等定点补，**不自动再跑全量**。
  - 新日志：`PARTIAL` / `RETRY-*` / `PARTIAL-NEED` / `PARTIAL-FILE` / `ROUND-DONE`；`DONE` 行加 `partial=N`。
- 手册 `references/00-乘方操作手册.md`：4.4 断点规则、4.5 日志表、4.6 失败处置、4.7 收尾（四类数字）、0.4 A 分支、0.5 模板、原因码表、附录 A/C/D 全部同步；**5 分钟对话反馈升级为硬指标**（T4：只写日志不算，两次对话输出间隔 >10 分钟＝违规，同轮累计 2 次立即停手）。
- 验证：`node --check newmat.mjs` rc=0；点名单条重试与断点记账、末尾重补逻辑见下一次实跑回执。

## 1.1.63

- `hourly.mjs`：**日志核对加一次容错重试**。提交成功后首次读不到那条「新建 / 一键控量」记录（`no-control-log-row`、`no-log-rows`、或预算/时长/时间不符）时不再直接告警，而是**关掉该账号标签页重新打开**（单纯 F5 刷新清不掉残留），再读一遍日志；第二遍仍不过才推「提交成功但日志核对不一致」，文案标注「第二次仍失败」。日志留痕「日志核对未通过（…ms），关闭标签页重开后再核对一次…」/「重试核对：通过|仍未通过」，`actions.jsonl` 增 `logRetry {tried, ok, firstErr, firstMs, reopenMs}`。（用户 2026-12-17 定：日志核对不成功就重新加载标签再看一次，只加一次容错）
- `daily-supervisor.mjs`：修**重复拉起看门狗 / 素材巡航**——模块级 `wdPid` / `matPid` 记忆 pid，已在跑就早退（pid 文件还没落地时的双拉）；看门狗 spawn 改 `detached: true` + `unref()`，守夜退出不再带走看门狗；`runOnce()` 返回 4（「已有一个巡航在跑」锁）不再当异常 30 秒重试，改为 120 秒复查静默跳过。
- `watchdog.mjs`：退出码 4（「已有看门狗在跑」）不再按异常排重拉；新增 **120 秒重启宽限**（`RESTART_GRACE_MS`，看 `supervisor.pid` 的 mtime）——守夜刚起时既不判心跳过期，也不判 `watch.pid` / `material.pid` 缺失，修掉每次重启必推的「🚨巡航可能卡住」+ 1 分钟后「✅已恢复」两条误报。
- 验证：两文件 `node --check` 通过；16:04 重启后守夜日志只有一次「看门狗已拉起 / 素材巡航已拉起」，135 秒内通知条数 0 增量（旧代码同样操作推 2 条）。

## 1.1.62

- `hourly.mjs`：新增 **`:05` 回读上一小时**。整点后平台还会补记消耗、净成交会因退款回冲变动，时中快照可能显示「ROI 达标」，定稿后其实已跌破阈值（2026-12-16 13 时 2.89 → 1.93 就是这样漏控的）。`:05` 轮改用「上一小时」定稿值判定，并加两条护栏：上一小时整段处于停机 → 不判不控（`downtime`）；该小时在 `:15`–`:55` 已控过 → 只回读、不重复提交（`already-controlled`）。`store.mjs` 默认节点同步加 `:05`。
- `hourly-data.js`：分时查询起点改为「26 小时前那天 00:00」，跨天时 `:05` 回读昨天 23 时不丢行。
- 新增**素材数据巡航** `material-watch.mjs`（只读）：每 `:10` / `:40` 扫计划详情「素材 → 视频」，按整体消耗倒序读当天累计值，命中「消耗 > 100 元且 1 小时净成交 ROI < 1.50」或「消耗 > 80 元且 ROI = 0」推一条汇总 + 截图（事件 `material`，0 命中静默，不控量、不暂停）。
- `watchdog.mjs` / `daily-supervisor.mjs`：守夜负责启停素材巡航，看门狗检查 `material.pid` 与 `material-heartbeat.json`，掉线或心跳过期自动拉起（暂停状态不拉）。
- `hourly.mjs`：0 轮播报对象补 `rounds: 0` 字段。
- 文档：`SKILL.md` 增第 11 节素材巡航、判定节点改 `:05/:15/:30/:45/:55`、脚本清单补三个新文件；`references/01-规则口径.md`、`references/03-脚本用法.md` 同步。

## 1.1.61

- `flow.sh`：清掉启动时那行「syntax error near unexpected token `(`」——内联后台心跳子 shell 在 MSYS 下会被 `bash -c` 重新解析并把函数定义塞进错误信息。改为**阶段心跳**：不再起后台进程，每过 `QC_HEARTBEAT_SEC`（默认 300 秒）在阶段/每组前后补一条 `HEARTBEAT` 行；外部仍可用 `scripts/heartbeat.sh <日志> [间隔秒]` 盯日志。
  - 验证：不存在的表 + `QC_LIVE` 走完整启动路径，`syntax error` 行数 = 0（1.1.60 版本同样路径必现 1 行）；脚本 0 秒返回，不残留子进程。
- 手册：0.9 差异表心跳行补「1.1.61 起 flow 内部改阶段心跳（无后台子 shell）」。

## 1.1.60

- `flow.sh`：补素材组「返回 0 但没勾完」也重试——`rc=0` 且 `cand>0 && clicked<cand` 时打 `MAT-PARTIAL`，解析该组 `ACCT-SEL <号> … failed=N`，只对 `failed>0` 的号跑一次 `newmat apply --plan=… --acct=<号> --force`（`MAT-PARTIAL-OK` / `MAT-PARTIAL-FAIL`）；`failed=0` 的号按成功记；`FLOW-DONE` 增「部分重试失败=N」。（用户 2026-12-17「可以」：晚晚星河组 `cand=4 clicked=1` 但 rc=0，E1 逐号重试没触发）
- 手册：0.9 差异表加「部分失败重试」行、6.5 加 1.1.60 段、13 章原因码加 `MAT-PARTIAL*`。
- 验证：`bash -n` 通过；用真实日志 `qc/apply/mat-1884641262890456.log` 验解析 → 只提取 `晚晚星河 failed=3`；无 failed 行日志 → 0 个待重试号。

## 1.1.59（2026-12-17）

E5 落地：flow 收尾自动索引（用户 m24821「继续」）。

- `flow.sh` 收尾在 `back` 之后：收集**本轮真正补上的计划**（ADD 成功 / MAT 该组有成功记录）→ `matlib-xlsx.mjs --only=<ID,ID>` 出 `align/素材库表单-<日期>-增量-HHmmss.xlsx` → `db.mjs build` 重建 `db.json`；日志 `INDEX 本轮计划=… 增量表=…`、`DB 重建完成`。
- 本轮零成功 → `INDEX 本轮没有真正补上的计划，跳过增量表与 db 重建`（不出空表）；`--no-index` / `QC_NO_INDEX=1` 跳过整个收尾索引（日志 `INDEX 已跳过`）。
- 原先「跑完手动再导全量素材库表」的负担去掉；全量表仍可随时手动跑。
- 文档：手册 6.5（1.1.59 收尾索引 + 用法/环境）、11.3（收尾自动做增量）、12 命令表、0.9 差异表；命令表重生成。

## 1.1.58（2026-12-17）

按 1.1.57 收尾时的待办继续：E5 素材库表增量导出 + F11 CDP 连接统一重试（用户 m24751「继续」）。

- **F11 CDP 统一重试**：新增 `scripts/cdpconn.mjs`，包住 `connect/listPages`——失败自动重试 1 次（`QC_CDP_TRIES` 可配，默认总 2 次），每次打 `CDP-RETRY <label> 第i/N次失败：<原因>`，仍失败抛最后一次错误；`newmat/copy/snapshot/capture/edit-plan` 五处改为从它 import，**不改 `assets/live-control/scripts/cdp-lib.mjs`**（那边另有会话在改）。顺带修 `edit-plan.mjs` 用绝对 `file:///…` 路径 import 的写法（换机器就炸），改为相对路径。
- **E5 素材库表增量导出**：`matlib-xlsx.mjs` 新增 `--only=<计划ID,ID>` 与 `--since=<epoch秒|ISO>`（`syncedAt` 兼容 ISO 字符串/秒/毫秒）；带过滤时默认输出 `align/素材库表单-<日期>-增量-HHmmss.xlsx`，**不覆盖当日全量「素材库表单」**；非法 `--since` 打 `ERR-BAD-SINCE` exit 2。
- **文档**：手册 0.9 差异表加 1.1.58 两行、11.3 收尾给增量命令、12.3/12.5 命令表、13 章原因码、附录 A；命令表重生成。

## 1.1.57（2026-12-17）

用户 m24641「继续」：按 1.1.56 收尾时列的待办继续做（E2/E6+F9/F12/F13；E5 素材库增量导出与 F11 CDP 重连留后）。

- **E2 `--only` 预过滤**：`align-add.mjs report --only=2,3` 只解析选中行的短链，未选中行不抓链、不判号，回传保留原表内容（标记 `only-skip`）；大表补做部分行时省掉整表抓链。
- **E6 回传复核**：`back` 读素材库 `sel`，原判「已添加」但该 vid 的 `sel` 不是 1 → 改「待核」并在说明里写「回传校验：素材库 sel=无记录/0」，日志 `VERIFY-ok` / `VERIFY-待核=N`。
- **F9 断点自愈 + verify**：新增 `align-add.mjs verify --plan= --acct= --json=`（该组所有 vid `sel=1` 才 exit 0）；`flow.sh` 命中 `.done` 先 verify，核不过删 done 重跑并打 `DONE-STALE`，`FLOW-DONE` 增 `自愈=`。
- **F12 重开标签脚本进插件**：新增 `scripts/reopen-tab.cjs <aavid>`（关掉千川页 → 重开列表页 → 等 9 秒打 TABS）；`flow.sh` 优先用它，`QC_REOPEN` 可覆盖，找不到才回退 `qc/dev/reopen-tab.cjs`。
- **F13 确认单有效期可配**：`copy.mjs` 读 `QC_CONFIRM_TTL`（分钟，默认 5），`receipt-stale` 文案随实际值。
- **xlsx 写入安全**：新增 `writeXlsxSafe`，判定/回传写盘遇到 `EBUSY/EPERM`（文件被 Excel 打开）改存 `-r2.xlsx` 并打 `XLSX-BUSY`，不再整轮失败。
- **文档**：`00-乘方操作手册.md` 补 1.1.57 段（0.9 差异表、6.5 护栏、9.3/9.4 自愈、11.1 日志、12.4 verify、12.5 重开、13 章原因码、附录 A）；命令表重生成。

## 1.1.56（2026-12-17）

用户批准「高效与容错优化」（m24557 边界：**没读到**可重开重读 1 次，**读到之后**整轮不再读列表；m24561 失败号自动重跑 1 次；m24564 flow 总超时 60 分钟、「在投来源」可加；「审批执行」）。

- **F1 回写校验**：`flow.sh` 原来忽略 `align-add.mjs record` 退出码，record 失败仍写 `.done` 并计成功（假完成，断点会跳过）→ 改为 `ACCT_OK=1 && rcR==0` 才算成功，否则 `RECORD-FAIL` 计入 `回写失败=`。
- **F2 环境预检**：flow 开跑先 `curl /json/version` 验 9223，失败 `ENV-DOWN` exit 3；日志 `ENV-OK port=… pages=… qianchuan=…`。
- **F3/F4 熔断**：前 2 组成功=0 → `FUSE-EARLY` exit 4；连续 2 组同一错误码 → `FUSE-SAME` exit 5；`FUSE-ZERO` 保留。
- **F5 台账**：`qc/apply/ledger-<日期>.tsv`，每组一行（状态/cand/clicked/sel/耗时/record失败）。
- **F6 在投来源**：判定 JSON 与回传表统计页增「在投来源」「在投快照」。
- **F7 总超时**：`QC_FLOW_MAX_MIN` 默认 60，超时 `FUSE-TIMEOUT` exit 6。
- **F8 `--aavid` 必填**：去掉硬编码 `1860422794525708`，缺参 usage + exit 2。
- **E1 失败号只重试该号 1 次**：整组素材失败时按 `--acct=<号>` 逐号重试，不重做整组。
- **E3 内置心跳**：flow 后台每 5 分钟写 `HEARTBEAT … phase= log=` 到 flow 日志，退出时 `trap` 清理。
- **L1 在投只读一次**：`newmat enum` 打 `LIVE-SNAPSHOT <file>`；flow 抓该文件传给 `align-add queue --live=`，本轮不再读列表；`QC_LIVE` 可显式指定。
- **文档**：`00-乘方操作手册.md` 同步 1.1.56（0.9 差异表、1.8 闸门、4.2 只读一次、6.5 护栏、9.3/11.1 台账、第 13 章原因码、附录 A）；命令表重生成。

## 1.1.55（2026-12-17）

用户批准 4 条手册-代码差异修复（m24418「2.批准」），并把《乘方操作手册》装进技能包：

- **枚举失败 1-A**：`newmat.mjs` enum 坏数据重读循环 2 次 → **1 次**（关标签重开 → 重读 1 次 → 仍不行用最新 `plans-live`）。
- **加号失败 2-A**：`flow.sh` ADD 段落改 3 次尝试——第 1 次失败原样重试；第 2 次失败打 `ADD-TAB_BROKEN` → `qc/dev/reopen-tab.cjs <aavid>` 重开标签 → 只重试该条；仍失败 `ADD-FAIL 需人工` 计数，不再静默。
- **产物带时间戳 3-B**：`flow.sh` 回传表、`align-add.mjs` 判定 xlsx/json 与 `back` 回传默认名全部带 `YYYYMMDD-HHmmss`，永不覆盖（素材库表单与 db.json 是可重建索引，同日覆盖为最新）。
- **硬护栏**：新增 `scripts/heartbeat.sh <日志> [间隔秒]`（超时打 `HEARTBEAT-STALE`）；`flow.sh` 末尾零成功熔断（`成功=0 且失败≥2` → `FUSE-ZERO` + `exit 4`）；`FLOW-DONE` 增加 `加号失败=`；新增 `scripts/cmdtable.mjs` 自动生成 `references/命令表-自动生成.md`；看门狗统一由 `QC_WATCHDOG` 覆盖。
- **文档**：新增 `references/00-乘方操作手册.md`（13 章 + 附录 A–D，铁律/闸门/决策树/故障速查/命令表/原因码）；`SKILL.md` 顶部加「先读手册」指针，冲突以手册为准。
- **修正**：`align-add-apply.sh` 的 `--days` 默认 7 → **30**，与 `selrule.RECENT_DAYS=30` 对齐（原来定点补素材只补近 7 天，与在投补素材口径不一致）。

## 1.1.54（2026-12-16）

- 加抖音号目标计划规则按用户 2026-12-16 原话（m20664）落进脚本（`align-add.mjs` judge）：商品×负责人在投计划**只有 1 条 → 直接加**；**多条 → 取计划名含「新达人」的那 1 条加**；没有、或多条都含「新达人」（无法唯一确定）→ 留人工并在回传表列出候选。
## 1.1.53（2026-12-16）
- 修「状态筛选没切到投放中时，枚举只读到第 1 页 10 条就当真在投集合」（18:36 事故：FILTER-ONCE fail → ROWS first=10 → LIVE-ENUM plans=10 → live=10，7 行误判商品不符、15 行误判需加号）：
  - newmat.mjs enum：把「状态筛选成功」纳入枚举有效条件（filterOk）；读到 0 条或 filter=fail 都算没成功 → 重载列表重读，最多 2 次。
  - 2 次仍没成功 → 不再退出，改用上一次成功枚举的 align/plans-live-*.json（rows 非空的最新一份）当在投集合，日志 LIVE-ENUM-FALLBACK 用上次成功的 <file> plans=N；不写新文件、不动 live 标记。
  - flow.sh：枚举未成功时继续跑（不再 exit 4）。
- 1.1.53b（同轮补充，用户批准）：枚举增加「共 N 条记录」核对——读到的条数 < 总数也算没成功（实测 2026-12-16 19:06 列表页弹出 P9「投放权限已失效」遮罩挡住分页，只读到 10/37 条）。
- 1.1.53b：`newmat enum` 不再复用 state 里的旧 queue（必须实时枚举；否则上一轮只读到 10 条会被当队列直接 RESUME，第二次跑仍是 10）。
- 登记 P9 弹窗（列表页「以下投放权限已失效…」），处理方式＝真实鼠标点「我知道了」。
## 1.1.52（2026-12-16）
- 修「枚举读到 0 条仍当成功、拿素材库已停投计划顶替」（2026-12-16 18:07 事故，flow-1216k.log：LIVE-ENUM plans=0 + live=0，随后把素材补进已停投的 1884435205475588 / 1884248805251124）：
  - newmat.mjs enum 模式：读到 0 条先截图 qc/enum-empty-*.png 并重载列表重读，最多 2 次；仍 0 条则截图 qc/enum-fail.png + LIVE-ENUM-FAIL + 退出码 9，不写 plans-live 文件、不动 live 标记。
  - 枚举成功后把计划级在投标记写进素材库：align/matlib/plan-<id>.json 加 live: true/false + liveCheckedAt，日志 LIVE-FLAGS live=N off=M。
  - flow.sh：枚举失败（非 0 退出码）直接 ERR 枚举在投计划失败… + exit 4 中止，不再回落 syncedAt 批次。
  - align-add.mjs：loadLive 只认 rows 非空的最新文件；在投集合为空 → ERR 在投集合为空… + exit 4；商品×抖音号、商品×负责人两处候选一律硬过滤 live.live.has(id)（原来 live.size===0 时等于不过滤）。
  - copy.mjs：删除旧计划写 live=false（live-off），新建计划写 live=true（live-on）。
## 1.1.51（2026-12-16）
- 修「保存明明生效但 edit-plan 退出码 1、flow 记 ADD 失败」（2026-12-16 18:05 实测 plan 1884338748117092）：点「保存」后页面立刻跳转，`wait(page, onList, …)` 里的 Runtime.evaluate 抛 `Inspected target navigated or closed`，异常冒到 main 打成 `ERR save-click` + rc=1（1.1.49 只兜了 clickAt 自己抛异常的分支）。新增 `navSafe(pr)`：只有「页面已跳转/目标关闭」类异常视为成功，其余照旧失败；savePlan 里 3 处 `wait(onList)` 全部改用它。

## 1.1.50（2026-12-16）
- flow.sh 补素材按计划归组（用户 2026-12-16：「补素材也是一个计划下加号的抖音号一次补完，不要一个一个补」）：`declare -A MAT_GROUP` 把同计划待补的号拼成一次 `newmat.mjs apply <aavid> --days=30 --plan=<plan> --acct=A,B --force`（一个素材弹窗、勾完一次提交），跑完再按号逐个 `align-add.mjs record` 回写状态与 done 断点，日志改 `=== MAT 组 [n] plan=… 号=N 个: …`。

## 1.1.49（2026-12-16）
- 修「加号已保存成功但 flow 记 ADD 失败」（用户 2026-12-16 17:50 现场）：点页底「保存」时页面立刻跳转，CDP 抛 `Inspected target navigated or closed`，该分支返回 ok=true(nav) 却没打 `save-done`，flow 按日志判定即判失败。现在 navErr 分支先 `mark('save-done', ... ok=true(nav))` 再重连列表，flow 与回传表按真实结果计数。实测同组 19→22 个号、`ACCT-FILTER want=栗汁儿 found=1/22`，服务端已含新号。

## 1.1.48（2026-12-16）
- 修「页底保存按钮 8 轮 0 命中、加号没保存却报 ADD ok」（用户 2026-12-16 指出现场）：
  - edit-plan.mjs 里 SCROLL_JS 常量从来没定义（2026-12-14 改动引用漏实现），scrollToBottom() 每次抛 ReferenceError 被吞 → 页面根本没滚动。补上实现（scrollingElement + window + 所有 overflow-y 容器），滚到位置不再变化（最多 6 轮）；仍找不到保存则全页找 + scrollIntoView 再取坐标，最后才截图 qc/save-nobtn.png 报错。
  - flow.sh 加号判定改严：只有本组 edit-plan 退出码 0 且日志出现 save-done ... ok=true 才算 ADD ok；只有抽屉计数变化（acct-applied）一律算失败。
  - flow.sh 抖音号按计划归组：同一计划下待加号的号拼成 --names=A,B,C 一次勾完一次保存（日志 ADD 组 plan=.. 号=N 个），补素材仍按号逐个跑。

## 1.1.47（2026-12-16）
- 修「加号保存后未等页面跳转就搜索计划ID，ID 被填进编辑页计划名称输入框」（用户 2026-12-16 实测指出）：
  - edit-plan.mjs savePlan() 判据去掉 toast 文案（保存成功/创建成功 未跳转时也可能命中），只认 location.href 回到 overall-prom 且不在 create-ad；30s 未回列表再等 15s，仍未回 → 截图 qc/save-notback.png 并抛错中止。
  - newmat.mjs searchPlanId() 打字前先看 URL：在 create-ad 或不在 overall-prom 就先 openList() 回列表；搜索框匹配加排除条件（1-50/计划名称，），不会再把计划ID打进编辑页计划名称框。

## 1.1.46（2026-12-16）

- 定点补素材「需加号」按 商品×负责人 自动定位加号目标（用户 2026-12-16 定）：
  - 该商品×负责人在投计划**只有 1 条** → 直接判「待补」并写目标计划，flow 先加号再补素材，一条命令跑完；
  - 在投计划**多条**（含含「新达人」的多条）→ 不加号，留人工，回传表备注里列出全部候选计划 ID+名称；
  - 在投计划**0 条** → 保持人工。
- 负责人取对齐表「负责人」列，与计划名里的负责人按去符号后「包含」匹配（当前负责人只有 橙子 / Sissy / Daisy）。

## 1.1.45（2026-12-16）

- 乘方所有列表操作统一先确认在「商品自选」（用户 2026-12-16 16:29：「乘方所有的操作，都是在【商品自选】里」「要就改全部一起改了；要确保有效」）：平台 navigate 到 overall-prom 后会停在上次的视图（实测停在「全店托管」），那里没有计划搜索框、没有「请筛选计划状态」，脚本读到 0 行还当成功——12-16 16:15 实测 ROWS first=0 / LIVE-ENUM plans=0 就是这么来的。
- 新增 assets/cf-product/scripts/listtab.mjs：ensureProductList(page, opts) —— 已在商品自选直接返回；否则点「计划视图」→「商品自选」，依次用 JS 点击、真实鼠标点击、重载页面 3 轮，每轮校验「计划搜索框 + 计划表格/状态筛选」（needStatus 可关），全失败截图留证并抛 列表不在「商品自选」，不再静默返回 0 行。
- 接入 5 处列表入口：newmat.mjs（openList / ensurePlanView）、snapshot.mjs（openList）、edit-plan.mjs（openList 包一层 openListRaw）、copy.mjs（ensurePlanList 先走守卫、老逻辑留作兜底）、capture.mjs（navigate 后先守卫一次）。
## 1.1.44（2026-12-16）

- **在投集合改由「实时枚举列表」决定，不再用 syncedAt 批次猜**（用户 2026-12-16 16:10「投放中的计划总共有多少条？你这个都不对」「补素材又不改变计划状态」）：实测此刻在投 37 条（列表 4 页全为投放中），而 syncedAt 批次推出 31/33/35，全不是真实值。原因：素材库只记录被扫过的计划，单条重试补素材会重刷同一计划的 syncedAt，把批次切碎；计划状态与补素材无关。
- 新增 `node newmat.mjs enum <aavid>`：只枚举列表（不点素材），写 `align/plans-live-<ts>.json`（`{aavid, ts, rows:[{id,name,status,text}]}`），日志 `LIVE-ENUM plans=N file=...`；`newmat apply/scan` 枚举列表时也顺手写这份文件。
- `flow.sh` 开头先跑一次 `enum`，失败才回落到 syncedAt 批次（打 `ENUM fail`）。
- `align-add.mjs`：存在 `align/plans-live-*.json` 时直接用它当在投集合（`src=plans-live(...)`），syncedAt 批次只作兜底。

## 1.1.43（2026-12-16）

- `align-add.mjs` 在投批次不再只看「最大批次」：把 `syncedAt` 晚于该批次末端的计划并进来（`+later=N`），避免个别计划被单条重试重刷后把真实在投计划挤出集合。

## 1.1.42（2026-12-16）

- **定点补素材的在投集合改取「最新一次全量扫描」，不再比计划数**（用户 2026-12-16 15:55 指出又在搜已删计划）：1.1.34 取「计划数最多的批次」，12-15 那批 35 条 > 12-16 中午全量 31 条，于是 16 条需加号行又指向了昨天已被复制流程删掉的老计划。现在先丢掉 `ids.length < maxN*0.6` 的小批次（单条 apply/retry 只写 1–6 条，不代表在投集合），再取 `to` 最新的一批；`--sweep-min-ratio=0.6` 可调。
- 实测：`src=matlib-sweep(31 plans 2026-12-16T03:26:47Z..2026-12-16T04:51:00Z)`（原来是 35 plans 12-15）。

## 1.1.41（2026-12-16）

- `flow.sh` / `batch-copy.sh` 启动时**自动定位 node**（用户 2026-12-16 选 A）：优先 `QC_NODE`，否则依次找 `~/.dsh/dsh-runtimes/*/dependencies/node/bin/node.exe`、`/c/Users/*/.dsh/dsh-runtimes/...`、`Program Files/nodejs`，最后 `command -v node`；都找不到才报错并提示设置 `QC_NODE`。根因：本机未安装系统 node（PATH 里没有），旧写法裸 `node` 直接 `command not found` 让脚本 1 秒退出（2026-12-15 `batch-copy.sh` 第 61 行、2026-12-16 `flow.sh` 第 32 行各踩一次）。

## 未发布（下一版）

- **素材数据巡航**（`material-watch.mjs` + `expr/material-scan.js`）：每 :10 / :40 只读打开计划「详情 → 素材 → 视频」，按整体消耗倒序读当天累计，投放中且「消耗 > 100 且 1小时净成交ROI < 1.5」或「消耗 > 80 且 ROI = 0」判低效，汇总推一条通知带截图（视口拉宽到 3200×1000 整屏，10 行全列）；0 命中不推、不做事重去重。接入守夜与看门狗（`material.pid` + `material-heartbeat.json`），暂停不复活不通知。
- **整点播报不补发停机小时**：`flushDueDigests()` 用 `run-state.json` 的 `startedAt` 判断，停机期间 0 轮的小时只记日志、不推送（用户 2026-12-16 定）；应跑却没轮次的小时照旧播报。
- **:05 回读上一小时**：节点加 `:05`，用上一小时的定稿数据判定（整点后回冲会改判）；该小时已控过则不重复控，整段停机则跳过，无数据静默。`expr/hourly-data.js` 的 StartTime 前移到 26 小时前那天的 00:00，保证 00:05 能回读昨天 23 时。

## 1.1.40（2026-12-16）

- 补素材单次提交上限 **195 张**（`--submit-at=195` 可临时覆盖）：平台素材抽屉「已选择 N/200」超 200 张时点「确定」不保存，现累计点到 195 张即停止点选，走原有提交流程（切到本次新增勾选最多的抖音号 → 点「确定」）；一批提交后若还有候选，下次再跑该计划即可（用户 2026-12-16 定，只改 `newmat.mjs`）。

## 1.1.38（2026-12-15）

- `batch-copy.sh` 队列支持第 4 列口径：`计划ID [后缀] [ROI] [1h]`，写 `1h` 时把 `params.metric=1h`（随后按 1 小时净成交创建）；不写则沿用原计划口径（用户 2026-12-15 批准）。
## 1.1.37（2026-12-15）
- 补素材点「确定」前，切到**本计划新增勾选最多**的抖音号标签再提交（原实现取「第一个勾上的号」，勾选少的号在前时提交状态易异常）；`ACCT-SEL` 日志新增 `added=N`（该号本轮新增勾选数）。

## 1.1.36（2026-12-15）

素材勾选规则三条链路统一（用户 2026-12-15 定「只要涉及素材勾选，统一规则和脚本」）：

- 唯一出口 `selrule.mjs`：新增 `RECENT_DAYS = 30`（时间窗口）、`FALLBACK_TOP = 3`（兜底条数）、`isCand()`（候选判定）、`pickFallback()`（兜底选卡）；`SELRULE_VER` 升 2。
- 判定公式：**未勾选 且 非黑名单 且（标题命中白名单 或 发布时间在近 30 天）**；`--days=N` 只作临时覆盖。
- `newmat.mjs`（在投补素材 / 定点补素材）、`pick-all.mjs`（复制链路）、`copy.mjs`、`align-add.mjs` 全部改读上面的常量与函数，删掉各自的 `7` / `3` 默认值。
- `whitelist.mjs`：白名单 JSON **不再写 `rule.recentDays`** —— 白名单只存素材质量（ROI>1.5 优质 / 高消耗低 ROI 劣质），时间窗口是独立一条规则；旧文件里的该字段被忽略。
## 1.1.35（2026-12-15）

补素材默认时间窗口 7 天 → 30 天（用户 2026-12-15 定）：

- `newmat.mjs` 的 `DAYS` 默认值改为 30（`--days=N` 可覆盖），`flow.sh` 调用同步 `--days=30`，SKILL.md 说明同步；判定规则不变——只勾「未勾选 且（发布时间在近 30 天 ∪ 标题命中白名单）」，黑名单照旧排除。
- 依据实测：89 条在投计划 8,459 张卡里已勾 3,368 张（39.8%），未勾 5,091 张中 91% 是 8 天以上老素材；放宽到 30 天可覆盖 2,465 张（勾选率约 69%），30 天以上仍只勾白名单。
- 复制计划（copy.mjs 白名单 `recentDays`）不变，仍按白名单文件里的 7 天。
## 1.1.34（2026-12-15）

定点补素材「在投计划」判定改口径（用户 2026-12-15 定「只认最近一次全量扫描的集合」）：

- 旧规则 = 素材库 syncedAt 在 24 小时内即算在投；实测把 12-14 扫过、12-15 已删除的计划也判成在投，flow 反复去搜已删计划 ID（12-15 那张 59 行对齐表判出的 11 组里 8 组是这种），空跑且看着像「素材库没更新」。
- 新规则 = 按 syncedAt 排序，相邻间隔 > 120 分钟切成批次，取计划数最多的那一批（并列取更新的一批）作为在投集合；日志 CONTEXT src 变成 `matlib-sweep(N plans from..to, gap<=120m)`，多计划小批量补素材不会把集合打散。
- 新增 `--sweep-gap-min=` 覆盖批次间隔（默认 120 分钟）。跑前先跑一次全量 `newmat.mjs apply`（它会给每条在投计划写 syncedAt），再跑 report/flow，集合才准。
## 1.1.33（2026-12-14）

编辑计划「加抖音号 + 保存」链路修三处真因（用户批准）：

- P7 气泡在 shadow DOM 里：旧 dismissKnown 只查 div/span/button 且要求按钮在视口内，火萤气泡在 firefly-react-content 的 shadowRoot（shepherd-element, z=9999）且按钮常被滚到视口外 -> 0 命中、静默跳过。改为递归 el.shadowRoot 找叶子文本「我知道了/跳过」，先 scrollIntoView({block:center}) 再真实鼠标点，最多 3 轮并复核消失（日志 p7-probe-N / p7-dismiss clicked=N）。
- 滚动容器是 HTML 不是 window：window.scrollTo(0, document.body.scrollHeight) 与 window.scrollY+innerHeight>=scrollHeight 判断对本页无效（HTML.scrollTop 实测 1200 而 window.scrollY 不动），保存按钮「找不到」。新增 scrollToBottom()：设 document.scrollingElement.scrollTop，并对所有 scrollHeight>clientHeight+40 && clientHeight>200 的容器滚到底（日志 scroll-bottom）。
- 保存按钮渲染有延迟：抽屉刚关时页底按钮还没进 DOM，一次性取 rect 会拿到空数组。改为最多 8 轮轮询（save-wait-k no-button），只在视口内取候选，失败截图 qc/save-nobtn.png 并打 save-nobtn-text。新增子命令 save（只保存当前编辑页，不重复加号）。
- P5 气泡吞口径点击：copy.mjs 切口径前先 Input.dispatchMouseEvent 把鼠标移到空白处 (30,740) 再点「24小时净成交金额」，修 metric24 fail（实测 metric24 ok(clicked)）。
## 1.1.32（2026-12-11）

- **新增 `scripts/flow.sh`：一条命令跑完「对齐表 → 加抖音号 → 定点补素材 → 回传表」**。`bash scripts/flow.sh "<对齐表.xlsx>" [--only=行号] [--limit=N] [--pair=计划ID:抖音号] [--force]`：`align-add.mjs queue` 出清单 → 逐组用 `acct-in-plan.mjs` 判号是否已在计划（已在就跳过加号）→ 不在则 `edit-plan.mjs` 加号并保存 → `newmat.mjs apply --plan --acct` 定向补素材 → `align-add.mjs record` 写状态 → 断点 `qc/apply/done/<计划>__<号>.done`（`--force` 忽略）→ 末尾 `back` 出回传表。全程一个标签页跑到底（`QC_NOCLOSE=1`），日志 `qc/apply/flow-*.log`。实测 26 行对齐表 8 组全成：已添加 21、素材未就绪 5，0 失败。
- **新增 `scripts/edit-plan.mjs`：编辑计划加抖音号并保存**。`node scripts/edit-plan.mjs run <aavid> <计划ID> --names="号1,号2" [--dry]`：抽屉计数按「实时增量」判定（每点一个号读一次 `当前商品已选: N/30`，不再用 before+expect 绝对断言）；保存判据改为事实判定——点击后页面跳转或出现成功提示即算保存成功（此前傻等 toast 30–50 秒）；内置 P7「我知道了」/P8「确定」处理，保存前滚动到页底并做三重滚动校验。
- **新增 `scripts/acct-in-plan.mjs`**：读素材库单计划快照 `align/matlib/plan-<id>.json`，判断某抖音号是否已在该计划里（输出 1/0），供 flow.sh 决定是否需要先加号。
- 弹窗清单登记 P7（编辑页「建议您开启『联盟合作达人自动投』」→ 点「我知道了」）与 P8（保存后「确定要设置吗？」→ 点「确定」）。
- 版本号 1.1.32。
## 1.1.31（2026-12-11）

- **「在投计划」只按 商品×抖音号 唯一命中（用户 2026-12-11 定）**：删掉 judge() 里「商品×负责人 最新在投计划」的兜底。该商品下找不到含该抖音号的在投计划时，判定直接写「需手动：计划里加抖音号」，回传表的 在投计划ID / 计划名 留空，不再指向一条不含该号的计划。依据实测：48 条当日同步过的在投计划里，23 条需加号行按 商品×抖音号 命中 0/23。
- 版本号 1.1.31。
## 1.1.30（2026-12-11）

- **回传表状态与时间修正（实测发现）**：① 跑过 apply 但复核仍 `sel=0` 的「待补」行，不再被归到「未执行/待复核」，改归「未勾上（卡片在但点不动）」；`待核` 仍是「未执行/待复核」。②「处理时间」和说明里的时间原来直接截 ISO 串（显示 UTC，比本地少 8 小时），改为按东八区显示。③「实测状态」列不再回显判定值：`已添加` 显示 `已勾选（sel=1）`，其余显示复核说明（如「卡片在但未勾上（复核 sel=0）」）。
- 版本号 1.1.30。

## 1.1.29（2026-12-11）

- **回传表改为「原表不动、只在末尾加列」（用户 2026-12-11 定）**：回传表现在以对齐表原样为底——列名、列顺序、行顺序全不改，只追加 `目标计划ID / 目标计划名 / 抖音号 / 视频ID / 说明-证据 / 处理时间` 六列；表里本来就有「处理情况」列时，状态直接写进那一列，不再另起一列重名。判定 JSON 里同时存下原表整块（`rawHead`/`rawRows`/`src`），所以 `back` 不需要再读原文件，也不怕原文件被改。
- 原始「日期」列如果是 Excel 日期序列号，回传表里格式化成 `YYYY-MM-DD`。
- 主表 sheet 名改为 `回传`；`需人工`、`统计` 两张附表保留（附表行序不为准，只当索引）。
- 版本号 1.1.29。

## 1.1.28（2026-12-11）

- **定点补素材执行改为 shell 执行器（用户 2026-12-11 批准）**：`align-add.mjs apply` 原来用 `spawnSync` 起 `newmat.mjs` 子进程，DSH 沙箱下 node 再 spawn node 被拒（`EPERM`），表现为每组 `rc=null`、0 秒、日志空白，只有提权才跑得动。新增 `scripts/align-add-apply.sh`：先 `align-add.mjs queue` 出「计划 / 抖音号 / 账户 / 行号」清单，bash 逐条起 `newmat.mjs`，再 `align-add.mjs record` 回读素材库写状态；不 spawn、不需要提权，单组耗时与原来一致。
- 新增子命令 `queue`（把 `report` 的执行组写成 TSV，`--only/--limit` 生效）与 `record`（按单次日志 + 判定 JSON 复核一个组并写 `align/align-add-state.json`）。`apply` 保留；`spawnSync` 失败时日志打 `SPAWN-FAIL <错误>` 并提示改用 shell 执行器，不再只留 `rc=null`。
- 状态映射修正：有卡但目标 vid 不在该抖音号卡列表时记「素材未就绪，需手动（cand=0，不是点不动）」，不再误标「未勾上（卡片在但点不动）」；12-11 的 沐熊熊呀 / 你咋又这样 / 晚晚不晚 三条即属此类。
- 版本号 1.1.28。

## 1.1.27（2026-12-11）

- **在投集合改读素材库新鲜度（用户 2026-12-11 定）**：`align-add.mjs report` 原来用 `align/plans-live-*.json` 的「投放中」判在投，那份清单靠 `snapshot.mjs` 全量重扫才更新（每计划整页导航，45 条约 50 分钟）。现在改为按素材库 `align/matlib/plan-<计划ID>.json` 的 `syncedAt` 取近期同步过的计划（默认 24 小时内，`--fresh-hours=N` 可调）；素材库全空时才回落 plans-live。日志 `CONTEXT` 增加 `src=` 标明来源。
- **文档写死「严禁私自跑 snapshot」**：`SKILL.md`（素材库三来源、与快照分工、三个关键、两层证据）与 `references/08-定点补素材.md` 在投清单条目统一改为「素材库随任何素材变动动作实时更新 + 没有用户命令严禁跑 `snapshot.mjs`」。
- 版本号 1.1.27。

## 1.1.26（2026-12-11）

- **`db.mjs build` 并入 `align/matlib/plan-<计划ID>.json`**（用户 2026-12-11 批准）：复制计划 / 补素材每次跑完只写单计划素材快照，总库 `align/db.json` 原来不读它，导致刚复制的新计划在总库里查不到、按总库核对素材会误判「没加」。现在 build 会把这些快照一并解析成同结构记录并入：`addTime` 取 `syncedAt`，`publishTime` 由卡片 `ct`（+08）换算成与 CSV 相同的 `YYYY-MM-DD HH:mm`，`mode` 记 `matlib`，并带 `vid` / `sel`（该卡在计划里的真实勾选态）。
- 去重与优先级：CSV 记录优先，matlib 只补缺（同一条命中时把 `sel` 补给已有记录）；命中数分别计入 `dup`（CSV 内重复）与 `matlibDup`（与 CSV 或彼此重复），不静默丢弃。
- 新增参数：`--matlib=DIR`（可多次/逗号分隔，默认 `$QC_WORKDIR/align/matlib`）、`--no-matlib`（退回 1.1.25 行为）。build 日志加 `matlibFiles=` / `matlibRaw=` / `matlibDup=`。
- 实测（2026-12-11，账户 1860422794525708）：`rows 4111 -> 8794`（matlib 5501 条、其中 818 条重复），`plans 100 -> 117`、`awemes 242 -> 264`；三个新复制计划全部进库且 `sel` 计数与回执一致（1884248805251124=127 卡/48 勾、1884249274311911=71/51、1884249700382923=18/14）。

## 1.1.25（2026-12-11）

- **三处素材添加统一「读卡」（用户 2026-12-11 选 C 方案）**：计划复制（`copy.mjs` → `pick-all.mjs`）、补素材（`newmat.mjs`）、定点补（`align-add.mjs` → `newmat.mjs`）原来各自写一套读卡/等卡，1.1.24 的提速只落在 `newmat.mjs` 一条链路上，复制链路每号仍固定多等 1.5 秒 + 空转滚动。抽出 `assets/cf-product/scripts/matcards.mjs` 作为唯一实现：`waitCards()`（150ms 轮询卡片数、空号「暂无可选视频」1.2s 判空、6s 上限记 `ACCT-SLOW`）、`collectCards()`（卡数 ≥12 补读一屏，读不到才回落老滚动循环）、`readCards()`、`POLL_JS`、`SCROLL_STEP`。点击与提交逻辑一概不动（勾选真实态校验是安全线）。
- 复制链路（`pick-all.mjs`）改用 `matcards.waitCards()`：去掉写死的 `sleep(1500)` 与 `pollCards`，每号只等卡真正出现。改前实测 6.6 / 7.9 / 5.5 秒每号（19 / 20 / 6 个号的计划）。
- **修 `copy.mjs all` 发布后加素材要二次导航、且可能连错标签页**：原来 `cmdAll` 自己 `connectFor` + `openList` 找到新计划行，然后重新分发 `materials --row-ready`，`cmdMaterials` 又 `connectFor` 一次（按 URL 里的 aavid 猜标签页）；浏览器同时有多个 overall-prom 标签时（reopen-tab 留下的）会连到另一个标签页，`rowState` 得到 rows:0 / rows:10，报「当前界面不是目标计划行」中止，用户侧表现为列表加载两次。现在 `cmdAll` 把握着的 page 直接交给素材阶段（`PREPAGE`），不重连、不二次导航；`--row-ready` 校验失败时先按计划名重搜一次兜底，不再直接中止。
- 版本号 1.1.25；验证方式：对在投计划跑 `copy.mjs materials <aavid> <计划ID> <params> --picktest`（勾完取消、不提交），对比每号耗时。

## 1.1.24（2026-12-11）

- 素材弹窗读卡提速（用户 2026-12-11 批准）：实测同一抽屉里卡片是一次性全渲染（30 张卡的号也是 0→30 一步到位，滚到底新增 0 张），原来每个号都把整列滚 12 屏纯属白滚。
  - 新增 `waitCards()`：每 150ms 探一次卡片数，出现即读；读到后隔 400ms 再读一次并合并（防漏）；上限 6 秒（`QC_WAIT_MS` 可调）。
  - 去掉固定 `sleep(1500)` 与「连续两次签名一致」的空转（原来传的是上一个账号的签名，永远判不稳定，白等 1.8–2 秒）。
  - 0 卡 + 「暂无可选视频」文案 → 1.2 秒判空跳过，日志 `ACCT-EMPTY`（原来数满 40 轮 + 3 次重试，10–20 秒）。
  - 6 秒仍未出卡 → 记 `ACCT-SLOW` 并回落老逻辑（滚动扫描 + 稳定判读），不静默跳过。
  - 点卡不变：第 1–12 张直接点，第 13 张起先 `scrollIntoView` 再点。
- 实测（`newmat.mjs scan`，账户 1860422794525708）：28 张卡的号约 3–4 秒、30 张卡约 4 秒、0 卡号 1271ms / 1275ms；4 个号合计 9 秒（老逻辑同批约 25–45 秒）。
## 1.1.23（2026-12-11）

- 修 `batch-copy.sh` 批量只跑 1 条就退出的缺陷：队列原来用循环重定向 `done < "$QUEUE"` 提供，循环体里启动的 node 子进程继承了这个 stdin，其中一个把文件读到末尾，回到循环开头 `read` 直接遇到 EOF，于是脚本处理完第 1 条就打印 `BATCH-DONE 处理=1`、退出码 0 正常退出，队列剩下 4 条无人处理且不报错。改为独立 fd：`while IFS= read -r line <&3 …` + `done 3< "$QUEUE"`，子进程再怎么读 stdin 也吃不到队列。
- 12-10 晚实测：5 条队列第一次只跑了 1 条；人工把同一条命令重跑 5 次（每次跳过 `.done` 已完成的）才补齐。修完后一次跑完。

## 1.1.22（2026-12-10）

- **定点补素材并入 `qianchuan-cf-product`**（撤销 1.1.21 的独立第三技能 `qianchuan-align-add`）：脚本移到 `assets/cf-product/scripts/align-add.mjs`（同目录 import，不再需要 `ALIGN_ADD_SCRIPTS` 环境变量），口径写进 `assets/cf-product/references/08-定点补素材.md`，SKILL.md 顶部加「素材生产线总览」路由表。理由：计划复制 / 补素材 / 素材核对 / 定点补素材是同一批数据、同一套判据（selrule）的四个环节，拆成两个技能必然重复写口径、迟早漂（12-10 定点那版漏黑名单即此）。

- 新增第四个能力：**定点补素材**（`align-add.mjs`）。输入一张素材上传对齐表，输出一张带「处理情况」的回传表。
- 新脚本 `assets/cf-product/scripts/align-add.mjs` 四个子命令：
  - `report`：短链解析成视频ID（复用 align-links.mjs，缓存 qc/links-cache.json）→ 与素材库精确比对 → 判状态（已添加 / 待补 / 待核 / 黑名单跳过 / 需手动加抖音号 / 素材未就绪 / 未勾上）；出四表 xlsx（对齐明细 / 待补清单 / 需人工 / 统计）。
  - `plan`：把待补行归并成「计划 × 抖音号」执行清单并打印（不动页面）。
  - `apply`：逐组调 newmat.mjs apply --plan --acct（一组一条、串行、真实鼠标点击），每组跑完回读素材库 sel 复核；状态写 align/align-add-state.json（断点续跑）；原始输出追加 newmat/align-add-<日期>.log。
  - `back`：把判定表 + 执行状态合并成回传表，处理情况四类：已添加 / 素材未就绪，需手动 / 需手动：计划里加抖音号 / 未勾上（卡片在但点不动），另加黑名单跳过与超时。
- **定位规则改为「商品 × 抖音号」**：12-10 实测按「商品 × 负责人最新」选计划，7 条计划全部 ACCT-MISS（账号不在该计划里）；同一商品同一抖音号在投计划唯一，按它定位才准。
- 判据与 copy.mjs / newmat.mjs 统一（selrule.mjs）：黑名单永不勾，其余以用户给的表为准。
- 不再注册独立技能：lib/index.js 仍是两个技能；cf-product SKILL.md 沿用铁律六条，并加一节「定点补素材」指向 references/08。
## 1.1.20（2026-12-10）

- 新增 `scripts/align-links.mjs`：素材上传对齐表按**视频ID精确比对**。把分享短链 `v.douyin.com/xxx` 用手机 UA 抓 302，取 `iesdouyin.com/share/video/<id>` 里的视频ID，再与 `align/matlib/plan-*.json` 卡片 `vid` 精确比对，判定「已添加 / 库里有但未勾选 / 未添加 / 短链解析失败」。
- 为什么要它：分享文案的标题会被抖音截断成「…」，`align.mjs` 只能按昵称+标题片段模糊匹配（12-10 实测 33 行只判出 6 条已添加）；换成视频ID后 33/33 解析成功、判出 25 条已添加。
- 短链解析结果缓存在 `$QC_WORKDIR/qc/links-cache.json`，重复运行不再请求抖音（`--no-fetch` 只读缓存）。
- 用法：`node scripts/align-links.mjs check <对齐表.xlsx> [--out=结果.xlsx] [--json=结果.json] [--matlib=DIR] [--cache=FILE] [--timeout=15000] [--no-fetch]`，输出三 sheet：对齐明细 / 未添加清单 / 统计。
## 1.1.19（2026-12-09）

- 新增总开关 `run-state.json`（`runstate.mjs`）：`running` / `paused` / `scheduled`，为巡航唯一权威。用户说「暂停」时先写 paused 再结束进程，此后任何组件自检到非 running 都立即退出——不再出现「看门狗把暂停当成故障，每 60 秒重新拉起并推送已中断/已恢复」的循环。
- 看门狗 `watchdog.mjs`：启动前、每轮循环前、拉起守夜前都检查开关；暂停时直接退出且不拉起守夜。
- 守夜 `daily-supervisor.mjs`：启动时非 running 直接退出；运行中每 30 秒自检，暂停即自杀；不再拉起看门狗。
- 盯盘 `hourly.mjs`：--watch 模式启动即自检，运行中每 15 秒 + 每轮前自检，暂停即退出，不写心跳。
- 通知 `notify.mjs`：数据目录存在 run-state.json 且非 running 时，巡航类通知（事件非 manual/test）一律丢弃并返回 suppressed:true；没有该文件的历史目录不受影响。
- 定时器 `schedule-supervisor.mjs` 重写：把开关写为 scheduled，等待期间零动作、零通知；到点再写 running 并起守夜；等待中发现被改成 paused/running 则自动退出。
- 新增 `qc-live/start-cruise.mjs` / `stop-cruise.mjs` 与 `autostart/start-cruise.cmd` / `stop-cruise.cmd`：开启=写 running+起守夜；暂停=写 paused→杀看门狗→定时器→守夜→盯盘（固定顺序，禁止先删 pid 文件）。

## 1.1.18（2026-12-09）

- 修复 1.1.16 引入的回归：`newmat.mjs` 账号循环内 `lib.awemes.push(...)` 与 `rec.stale += stale` 两行在行级替换时被误删，导致每次 apply 写素材库都是空 awemes，saveMatlib 把 align/matlib/plan-*.json 覆盖成空（12-09 晚 45 条在投计划台账被清空，页面素材与线上计划未受影响）。
- 本次补回两行，素材库写入与 stale 统计恢复正常。

## 1.1.17（2026-12-09）

- 黑名单追加一条划入规则（用户 2026-12-09 定）：素材「整体消耗 > 80 且 综合营销ROI = 0」同样划入黑名单，永不勾选；ROI 的 - 按 0 处理。原规则「整体消耗 > 200 且 ROI < 1.4」保留，两条为「或」关系。
- whitelist.mjs 新增 --cost-zero=80 参数，rule 增加 costZeroGt，日志与 note 同步；selrule.mjs 注释同步（判据格式不变，仍按 标题 + 发布时间消歧）。
## 1.1.16（2026-12-09）

- 素材勾选判据升级为「标题 + 发布时间消歧」（新模块 scripts/selrule.mjs）：素材数据库里的 素材ID 与卡片 vid 完全对不上（实测 0/4427），只能按标题匹配；同一标题在库里有多个素材时，取「创建时间离卡片发布时间最近」的那一行来判定，避免同标题多素材串行。
- 新增黑名单：整体消耗 > 200 且 综合营销ROI < 1.4 → 永不勾选；ROI 的 - 按 0 处理（净成交为 0），满足消耗条件时同样进黑名单。whitelist.mjs build 产物新增 rows（创建时间/ROI/消耗/类别）与 stat.blk，titles 保留兼容。
- 零勾选兜底（默认开）：某抖音号跑完「白名单 ∪ 近 7 天」后一张都没勾、且原本也没勾选 → 取最近发布 3 条（排除黑名单）。补素材（newmat.mjs）与复制计划（pick-all.mjs）同时生效。
- 日志：WL-BUILD ... blk=N、WL ... rows=N key=title+ct、ACCT-READ ... blk=N、SELRULE {black,fallback,wl,recent}、FALLBACK ... picked=N。
## 1.1.15（2026-12-09）

- `copy.mjs confirm` 不再无条件重载列表页：此前第 331 行 `await openList(page, aavid)` 会在判定「capture 已搜过就复用」之前先整页刷新，搜索框被清空，导致复用分支（`confirm-reuse`）永远走不到、每次 confirm 都要多搜一次并刷新页面。
- 现流程：连上标签 → 关残留抽屉/弹窗 → 先 `rowState`，当前页就是该计划单条结果则只补一次回车把计数刷成 1、直接滚到计划行截图；不是才重载列表并搜 ID。
## 1.1.14（2026-12-09）

- `capture.mjs` 复制后缀识别补两条规则，修「计划名末尾日期前面是中文括号等非连字符时出现两个日期」（如 `水乳2.0&橙子--（伍））1204` → 旧 `…）1204--1209bmd`，新 `…）1209bmd`）：
  - 末尾 4 位形如日期（月 01-12 + 日 01-31）且前面不是字母数字 → 原地替换为本次后缀，不额外加 `--`；`1234` 这类非法月日不命中，避免误伤编号。
  - 匹配前先剥掉末尾 `bmd`，避免 `…--1208bmd` 变成 `…1208bmd--1209bmd`；剥掉后由 `wlPlanName()` 统一补回一个 `bmd`。
- 原有三条规则（`--1204$` / `--1204` / `-1204$`）行为不变。
## 1.1.13（2026-12-09）

- `copy.mjs confirm` 截图改为「滚到计划行 + 红色高亮 + 视口校验」：行不在视口内抛 `ROW-NOT-VISIBLE`，不再出图（此前截页面顶部，用户看不到计划 ID/名称/预算/ROI）。
- 删除双闸门：单条删除的确认单必须带 `userAck`（用户回「确认删除」后跑 `copy.mjs ack <aavid> <计划ID>`）；批量删除必须有 `qc/confirm/batch-ack.json`（用户亲口打出「批量复制」后跑 `copy.mjs batch-ack`，12 小时有效），否则 `delete --batch` 拒绝。
- 原「批量免确认」改为「批量需批量授权」，单条一律需用户确认语。

## 1.1.12（2026-12-09）

- `newmat.mjs` 新增 `--acct=<抖音号名>` 定点补：可多次或逗号分隔，只读勾指定抖音号 tab，其余号不读不勾；找不到时记 `ACCT-MISS`，命中数记 `ACCT-FILTER want=… found=n/m`。 定点补只读指定号，写库时与旧库合并（未读的号原样保留）；不合并会把整条计划的素材库截断成只剩被读的号。
- 素材库 `sel` 记录时机修正：原来在点击前快照卡片状态（`newmat.mjs` 旧 442 行），本次补上的卡片写库仍是 `sel=0`，导致素材库与计划实际不一致（12-09 实测 15 个抖音号如此）。现在点击并确认成功、且计划提交成功（`counter>0`）后，把确认勾上的 id 回写 `sel=1`；提交被取消（`NO-PENDING-SELECTION`）时仍保持原状态。

## 1.1.11（2026-12-09）

- 修 1.1.10 的误报：素材弹窗 DOM 同时存在多份同构副本（实测 x=820 可见那份与 x=1936 隐藏那份并存），原 PANEL_RECT 用 querySelector 取到隐藏副本，导致每条计划都判「素材弹窗在视口外」。改为遍历所有候选、取与视口交集面积最大的那份，日志带 n=副本数 / area=可见面积。
- 实测依据：1.1.10 批量跑 45 条，前 6 条全部 DRAWER-OFFSCREEN x=1936 秒失败；同一时刻的 1.1.9 成功跑里 WAIT-DRAWER 也是 x=1936，但卡片实际在 x=860 且 clicked=6。

## 1.1.10（2026-12-09）

- 素材弹窗整体停在视口外时快速报错，不再逐卡空转：drawerSettled 拿到面板左边界 ≥ 视口宽度 - 20 时记 DRAWER-OFFSCREEN 并抛「素材弹窗在视口外（x=…），需重开标签后重试」；勾选中途出现同样情况也立即中止该计划。
- 实测依据：1.1.9 首跑计划 1884020013811768，面板 x=1936 / 视口 1920，每张卡等 8s 后仍 noclick，单条计划被拖到 182s 超时；关标签重开后同一计划 cand=6 clicked=6 failed=0 提交成功（素材库 sel=10）。
- 与复制链路一致：复制遇「弹层在视口外」也是关标签重开（copy.mjs 注释）；此处把失败暴露成一条明确的 PLAN-ERR，批量跑完后按 ID 重试即可。

## 1.1.9（2026-12-09）

- 补新素材（newmat.mjs）与复制链路 pick-all.mjs 原样对齐，修「补素材点击全部落空」：新增 resetScroll（打开弹窗后、每个号切完 tab、勾选前各把横向 overflow 容器 scrollLeft 归零）与 drawerSettled（素材抽屉位置连续两次采样不变才算就绪，最多 12s）。
- 原因：1.1.8 只搬了复制链路的「坐标命中判定 + 单卡选中态复核」，缺了 resetScroll 与「渲染落定等待」。实测弹窗滑入瞬间卡片 x=1960/2133/2305（视口 1920）、确定按钮 x=1935，坐标全在视口外 → clicked=0；全批 cand=8 clicked=0，其中 1 条还报「提交后素材弹窗没关闭」。
- 等待条件从「出现 已选择 N/200 文字」改为「抽屉停稳」；切号后补 sleep(1500) 等网格重排；卡片不可点时最多等 8s 重取坐标，仍不行记 OUT-OF-VIEW；确定按钮视口外则重新等落定重取，取不到明确报错。
- 复核机制不变：点完按单卡真实选中态记账，未勾满阻断提交。

## 1.1.8（2026-12-09）

- 补新素材（`newmat.mjs`）点击补齐 1.1.6 复制链路的两处修复：点前先 `scrollCardIntoView` 把卡滚进可见区（白名单命中的多为 7 天以前的老卡，埋在素材弹窗长列表里，旧逻辑只在视口内找卡 → `noclick`），点完用 `selMapJs` 批量读真实选中态复核。
- 实测依据：1.1.7 规则首跑 8 条计划 `cand=24 clicked=4 failed=21`，4 条计划因 `NO-PENDING-SELECTION counter=0` 跳过提交（`ACCT-SEL 冒饭了 clicked=0 counter=0 failed=1` 等）。
- 复核对不上时记 `SELMAP-ERR`，绝不再把「点过」当「勾上」。

## 1.1.7（2026-12-09）

- 补新素材（`newmat.mjs`）勾选范围按用户 2026-12-09 要求改为：**未勾选 且（发布时间在近 N 天 ∪ 标题命中白名单）**。
- 原因：12-08 批量复制那批计划的素材勾少了，漏勾的多数发布于 7 天以前，旧规则「只补近 7 天」补不回来——改成白名单并集才能把漏勾的白名单素材补进在投计划。
- 白名单默认取 `align/whitelist-*.json` 最新一份（也可 `--whitelist=<文件>` 或 `QC_WHITELIST`），标题比对用 `normTitle`（去空白与 #），与复制用的白名单是同一份。
- 未命中且超期的仍记 `stale`、不补；日志新增 `WL <文件> titles=N`、`ACCT-READ … wl=N`、`PLAN … wl=N`（本次补的卡里有几张是白名单命中）。

## 1.1.6（2026-12-09）

- 修「素材勾选静默丢失」：素材弹窗里卡片在视口外时 `cardPos` 返回 `noclick`，旧逻辑只横向滚动、10 轮后把卡记成 `skipped` 就继续——计划照样提交。实测 12-08 那批里 `1884016151920698` 目标 23 张、实际只落 6 张（快照「共 6 个视频」），下游补素材扫描因此把未勾上的近 7 天视频当成「新素材」。
- 新逻辑：点前先 `scrollCardIntoView` 把卡滚进可见区再取坐标；点后批量读真实选中态（`selMapJs`），逐卡核对。
- 白名单模式勾选结果有缺口时**直接中止、不点「确定」**，日志 `PICK-VERIFY-FAIL`，`copy.mjs` 抛错「素材勾选未生效（已勾 x/y）」，计划不会被半成品建出来。
- 素材库 `align/matlib/plan-<id>.json` 改为写页面真实勾选态，不再写「打算勾」；补素材扫描新增 `--skip-file=<清单>`，刚复制的计划可整条跳过不读。
- 回归提醒：此改动只改勾选与记账，不动弹窗处理、删除/确认链路（仍严格）。

## 1.1.5（2026-12-08）

- 修「按计划名找新计划」认错行：旧逻辑精确匹配不到就退回全部候选、直接取第一条（日志却写 why:"newest"），同名相邻计划（如 `…1组/2组/4组--1208bmd`）会被认错，紧接着新计划加素材报 `ERR 打不开素材入口: norow`——12-08 批量 34 条里 10 条中招，只能事后按计划 ID 手工补素材。
- 新逻辑（用户 2026-12-08 定）：逐字比对计划名（空白、全角/半角括号归一），只认一字不差的那一条；一条都对不上就重搜，最多 3 次（第 2 轮前 reload 一次），仍对不上则截图 `qc/newplan-miss-<ts>.png` 后报错停止，绝不取第一条兜底；若真出现两条完全同名（平台本身不允许计划重名）则截图后停手。日志 `name-match` / `name-exact`。
- 耗时：正常路径 0 增加（比对的是已读到的行文字，不额外刷新/搜索）；只有列表尚未刷新时多一次重搜，约 10–15 秒/次。
- 自测三场景通过：3 条候选只认目标（1884015575650539）、单条直接认、不存在的名字 3 轮后停手报错且不改动任何计划。
## 1.1.4（2026-12-04）

- 修复 1.1.3 的真实缺陷：`rowState()` 注入页面的表达式引用了 Node 侧变量 `loose`，却没在页面内声明，运行时抛 `Uncaught ReferenceError: loose is not defined`，「行校验」三条路径全断：`confirm`（出不了确认单）、`delete`、`materials --row-ready`。改为把值注入页面表达式（`const loose=true/false;`）。
- 严格性零变化（用户 2026-12-04 明确要求）：`confirm` / `delete` 不传该开关，仍严格查三条（搜索框值等于计划ID、仅 1 行、该行含计划ID）；只有「新计划加素材」用宽松档，且只放宽第一条。
- `delete` 用法提示：TOKEN 是第 5 个位置参数，写成 `--token=xxx` 会命中「TOKEN 不一致」校验，报错里已写清。
- 发布前检查补充：凡注入页面的表达式必须在页面内自声明变量；发版前真机跑一次 `confirm`（只读、不删）。

## 1.1.3（2026-12-04）

- 「已在目标行」判定分两档（用户 2026-12-04 定：只放宽新计划加素材，确认删除不动）：新计划加素材用**宽松判定**（表格只有 1 行且含目标计划 ID 即可，不看搜索框里是名称还是 ID），避免「按名字定位成功 → 加素材时又退回按 ID 重搜」多一次整页加载；`confirm` / `delete` 仍用**严格判定**（搜索框值必须等于计划 ID）防误删。
## 1.1.2（2026-12-04）

- 复制链路少搜索（用户 2026-12-04 定）：capture 搜过一次后，`confirm` 与 `delete` 复用当前界面那一行，不再重复搜索（日志 `confirm-reuse` / `delete-reuse`）；单条复制全程只搜 2 次（原计划 + 新计划名）。
- 确认单有效期 30 分钟 → **5 分钟**；超时不报错，自动 reload + 重搜后继续删（`receipt-stale`）。
- 批量删除免人工确认：`delete --batch`（`QC_BATCH=1` 同效），`batch-copy.sh --auto` 自动带上；删除仍在同一界面完成，只保留「当前行 ID 校验」。
- 新计划只按名字搜一次：多条同名候选精确匹配后取最新一条并截图 `qc/newplan-multi-<ts>.png`，日志 `new-plan-pick`；`materials --row-ready` 直接复用该行，不再按 ID 二次搜索。
- `materials` 第 2 个参数支持计划名称；`delete`/`confirm` 参数加数字 ID 校验，`materials` 误传 `*.json` 直接报用法错误。
## 1.1.1（2026-12-04）

- 复制计划时同步在投素材库（用户 2026-12-04 定）：`copy.mjs materials`（含 `all` 一条龙）提交成功后，把本轮每个抖音号读到的全部卡片写 `$QC_WORKDIR/align/matlib/plan-<新计划ID>.json`，与 `newmat.mjs` 同一格式，回执打 `LIB-SYNC plan= awemes= cards= sel= prev= added= removed=`；`QC_MATLIB_OFF=1` 关闭。
- 新增 `assets/cf-product/scripts/matlib.mjs`：素材库写入器，按抖音号合并（本次读到的号覆盖，没读到的号保留），diff 只在本次读到的号范围内比较，避免误判删除。
- `pick-all.mjs` 卡片读取新增「是否已勾选」与抖音号 UID，随结果返回 `matlib.awemes`。
## 1.1.0（2026-12-04）

### 技能改名与合并

- `qianchuan-plan-copy` 更名为 `qianchuan-cf-product`「乘方推商品」，目录 `assets/plan-copy/` → `assets/cf-product/`。
- `qianchuan-material-align`（素材上传对齐查验）整体并入 `qianchuan-cf-product`：`snapshot.mjs / snap2records.mjs / db.mjs / align.mjs / xlsx.mjs` 移到 `assets/cf-product/scripts/`，两份 references 改名为 `06-匹配规则与字段口径.md`、`07-在投素材库与快照.md`。一个技能装三件事：计划复制 / 补素材 / 素材核对；`lib/index.js` 的 `SKILLS` 由三条改为两条。
- `whitelist.mjs` 的 `readXlsx` 导入从 `../../material-align/scripts/xlsx.mjs` 改为同目录 `./xlsx.mjs`。

### 素材库表单随补素材自动同步（新）

- `newmat.mjs` 每读完一个抖音号的卡片，就把该计划的**全部卡片**（视频ID / 抖音号UID / 标题 / 发布时间 / 是否已勾选）覆盖写进 `align/matlib/plan-<计划ID>.json`，与上一版按视频ID比对，打印 `LIB-SYNC plan= awemes= cards= sel= prev= added= removed=`。写的是全量集合而不是「本次补的几条」，所以用户手工加/删的素材也会同步（自动 prune）。
- 新增 `scripts/matlib-xlsx.mjs`：读 `align/matlib` 导「素材库表单-<日期>.xlsx」（素材明细 / 计划汇总 / 说明），回执 `MLIB files= plans= mats= sel= out=`。

### 白名单逐条明细

- `pick-all.mjs` 白名单模式逐条打印 `WL-DETAIL {aweme, vid, publish, why, title}`（`why` = `wl` 白名单命中 / `recent` 近 7 天），`WHITELIST` 回执新增 `detail` 与 `dupDetail`，复制完可以直接回报勾了哪几条、发布时间是多少。

### 文档

- `assets/cf-product/SKILL.md` 重写头部：三个功能表、三个表单（素材数据表 / 白名单表单 / 素材库表单）与同步规则；新增「素材库表单自动同步（1.1.0+）」与「素材核对（原 qianchuan-material-align）」两节；脚本表补齐 matlib-xlsx / snapshot / snap2records / db / align / xlsx。
- README / locale/zh.json / docs/DETAIL.md 同步为两个技能（live-control + cf-product）。

## 1.0.50（2026-12-04）

### 复制默认白名单模式

- `copy.mjs` 未传 `--whitelist` / `QC_WHITELIST` 时，自动取 `$QC_WORKDIR/align/` 下最新的 `whitelist-*.json`（日志 `whitelist … auto=1`）。
- 仍可用 `--whitelist=FILE` 指定名单；`QC_WL_OFF=1` 或 `--no-whitelist` 回到全选模式。

### 白名单模式新建计划名统一加 bmd

- `copy.mjs create/all` 新增 `wlPlanName()`：白名单模式（默认）新建计划名末尾追加 `bmd`（如 `唇精华&Sissy--1204bmd`），`QC_WL_OFF=1` 时不加。

## 1.0.49

- **白名单同名标题只勾一张**（用户 2026-12-04 要求）：同一条创意多次上传，卡片标题完全相同，原逻辑会把它们全部勾上。现在 `pick-all.mjs` 的白名单勾选改成两段式：先把当前抖音号下的卡片全部读出来（只读不点），同标题的多张卡里只留「`createtime`（视频发布时间）与白名单「素材创建时间」最接近」的那一张，其余打印 `SKIP-DUP` 跳过；差值相同取 itemid 较大者。近 7 天命中且不在白名单的卡仍全勾。
- `whitelist.mjs` 产物 `titles[].cts` 记录同标题在素材数据库里的全部素材创建时间；`copy.mjs` 读白名单时解析成毫秒 `ctMap` 交给勾选逻辑；`WHITELIST` 回执新增 `dupSkipped`。

## 1.0.48

- **素材添加两种模式：全选（默认）/ 白名单**（用户 2026-12-04 要求）：
  - 新增 `scripts/whitelist.mjs`：从素材数据库 xlsx 抽白名单（默认口径「1小时净成交 综合营销ROI > 1.5」；近 7 天单独判定，不进白名单），产物 `align/whitelist-<日期>.json`，回执 `WL-BUILD rows= withRoi= wl= titles= dup=`。
  - `pick-all.mjs` 新增 `selectByWhitelist()`：逐号读卡片属性（`itemid / title / createtime / authoruid`），只勾「标题命中白名单」或「发布时间在近 N 天内」的卡；已选中的卡不重复点（卡片是开关式）。
  - `copy.mjs materials|all --whitelist=<json>` 透传；不传即全选。`QC_WL_DRYRUN=1` 只勾不提交，便于干跑。
- **修复：素材提交假成功**（用户 2026-12-04 实测指出）：原逻辑勾完直接盲点「确定」并把 submitted 记成 true；若当时停在 0 勾选的抖音号，「确定」是灰的，点了不生效、弹窗仍开着，计划里一条素材都没进去。现在提交前从勾选记录里挑「已选最多」的抖音号切过去，校验「已选择 N/200」N>0 且按钮 enabled 才点，轮询弹窗真关闭（最多 14s）才算成功，否则打印 `SUBMIT-FAIL`。
- **每个步骤入口先清气泡**（用户 2026-12-04 要求：进入新界面或刷新后先处理弹窗）：新增 `sweepBubbles(page, where)`，接在 nav-done / page-ready / 切视图 / 每次搜索前 / 列表就绪 / 抽屉素材 tab / 「添加视频」弹窗打开 / 发布前；单次全量扫描实测约 15ms，只有真点到气泡才多花 700ms，结束时打印 `bubbles` 统计（sweeps / found / ms）。

## 1.0.47

- **`capture.mjs` 默认不再统计素材清单（用户 2026-12-04 要求）**：素材全选时原计划「共 N 个视频」的统计没有用处，进详情抽屉读清单还容易超时；现在只在带 `--only`（或 `QC_MAT_LIST=1`）时才读 `materialsList`，全选复制直接跳过，`params.materialsList` 为空、SUMMARY 的 `mat` 显示 `skip`。
## 1.0.46

- **新增 `clearBlockers()`：切口径/填表前先清非必要气泡与确认框（用户 2026-12-04 要求）**。实测两种 aurora 弹层会吞掉真实鼠标点击：
  - P4「确定要切回1小时净成交综合营销ROI目标吗？」阻断确认框（`.aurora-qc-modal-wrap` + `.aurora-qc-modal-mask` z=2000）：点「1小时净成交金额」时冒出，遮罩在时 `elementFromPoint` 返回遮罩 → 所有点击无效；处理＝真实鼠标点「再用用看」保持当前口径。
  - P5「切换成「24小时净成交金额」后…」引导气泡：锚在单选上方、底边贴着单选区，移开鼠标即收起。
  - 接入点：`ensureMetric24` 开头（日志 `metric24-blockers`）、重试前、以及填表前（ROI/预算之前）；原 `dismissBubbles`（火萤 P1/P3）保持不变。
- docs：`references/05-弹窗清单.md` 新增 P4/P5 两节；工作区 AGENTS.md 弹窗清单同步登记。
## 1.0.45

- **新增 `assets/material-align/scripts/snapshot.mjs`：在投素材快照（只读）**。遍历账户「投放中」计划，逐个搜 ID → 开详情 → 素材 tab → 逐页读卡片（素材ID/昵称/抖音号/发布时间/文案）→ 关抽屉；不勾选、不点确定、不改任何计划。支持 `--plan` / `--queue` / `--skip` 断点续跑，产物 `align/snapshots/snap-<时间>.jsonl`。
- **新增 `assets/material-align/scripts/snap2records.mjs`**：快照 JSONL → `align/snap-records/records-snapshot-<aavid>.csv`，让 `db.mjs` 零改动即可把「在投素材」并入数据库。
- **核对口径升级为两层证据**：在投素材库（计划里现存的，谁加的都算）+ 历史加投流水。实测同一张 70 行表，纯历史库 29 已添加 / 41 未找到，加在投库后 44 / 26。
- **修 100+ 素材计划读不完的问题**：素材弹窗翻页从「页面内一次 eval 跑完所有页」改为「Node 侧分页、每次 eval 只解析一页」，避免单次 eval 超 240s 被判 CDP 超时；搜索回车改用 JS `KeyboardEvent`（`Input.dispatchKeyEvent` 不触发 React 搜索）。
- docs：SKILL 新增「第一步半：建/更新在投素材库」、三个关键、结论口径与常见坑；`references/02-在投素材库与快照.md` 记录快照口径、字段正则与实测数据。
## 1.0.44

- **新增「一条一条依次复制」脚本 `assets/plan-copy/scripts/batch-copy.sh`**（2026-12-03 用户要求）：
  - 队列文件逐条执行 capture → confirm → delete → all（含素材全选）。常规模式每条出确认图后停下等用户回「确认删除」，再用 `--approved=<TOKEN>` 续跑当前条；用户说「批量复制」时用 `--auto`，免人工确认、每条成功推 QQ + 企业微信。
  - 删除仍强制 confirm 确认单（唯一命中该 ID 的行 + 截图 + TOKEN），`delete` 内部再做唯一行校验；失败停在当条并写 `failed.txt`，不跳过、不换计划。
  - 状态目录 `$QC_WORKDIR/qc/batch/<队列名>/`：`<计划ID>.log` / `.token` / `.done`、`results.tsv`；`--dry` 只跑 capture 验证队列。
- **`capture.mjs` 增加 `metric` 字段**：从列表行「退款优化周期」读 `1小时/24小时净成交` 写进 `params.metric`，供 batch 决定口径（列表行另有「升级24小时净成交」宣传标签，正则必须锚定「退款优化周期」）。
- **`notify-media.mjs` 新增 `pushText` 导出与 `--text` 命令行**：batch 逐条推成功通知，推送失败不影响主流程。
- **`copy.mjs` 看门狗非 `all` 分支 150s → 200s**（materials 曾 129s 卡 popup 被杀）；**`pick-all.mjs` 去掉「0 卡片 → 点过滤不良素材刷新」**，无素材抖音号直接按空号跳过（2026-12-03 用户要求）。

## 1.0.43

- **修「乘方列表偶发加载不出来 → page-not-ready」**（2026-12-02 17:45 实测：两次刷新各 15s/12s 都没把表格画出来，再重读 12s 仍空，整轮 42.9s 后判 page-not-ready；下一轮点了一下「乘方」导航就恢复了）。
  - `hourly.mjs` 的 `refreshList()` 从「最多刷新 2 次」改为 **3 次**：第 3 次先点顶部导航「乘方」/「全域投放」（`expr/nav-click.js`）强制 SPA 重新初始化，等 1.8s 再刷新；等待时间分别放宽到 18s / 15s / 20s。
  - 第 3 次仍不就绪才判 `page-not-ready`，日志会写明「两次刷新仍未就绪 → 点导航…再刷新一次（第 3 次，等 20s）」。
- **巡航浏览器启动参数补 4 个反节流项**（`assets/live-control/scripts/start-qc.cmd`）：`--disable-background-timer-throttling`、`--disable-renderer-backgrounding`、`--disable-backgrounding-occluded-windows`、`--disable-features=CalculateNativeWinOcclusion`。根因是标签页 `document.hidden=true`（窗口在后台/被遮挡）时 Chrome 会节流渲染与定时器，正好表现为表格十几秒画不出来。
- 注：已启动的浏览器需**重启一次**才会带上新参数；用桌面快捷方式或 `start-qc.cmd` 启动都会带。

## 1.0.42

- **新增「分时段控量标准」**（2026-12-02 用户定的规则）：`rules.hourly.windows` 支持按时间窗口覆盖门槛与预算，`{ from:'17:00', to:'20:00', minCost:150, roiFloor:2.6, budget:120 }`；时间段左闭右开，`to` 允许 `24:00`，跨零点（如 23:00-02:00）按环绕处理。窗口外的时段回落基础值（`roiFloor`/`minCost`/`budget`）。
- `store.mjs` 新增 `activeWindow(rule, now)`：返回当前生效的 `{minCost, roiFloor, budget, controlHours, window}`；`resolveRule` 归一化并校验 `windows`（非法 `HH:MM` 丢弃）；`judgeHourly(target, hour, rule, now)` 按当前时刻取窗口，返回里带 `window` 与 `eff` 便于回溯，reason 文案补「消耗 X ≤ 门槛 Y（窗口 …）」「ROI X ≥ Y（窗口 …）」。
- `hourly.mjs`：判定日志追加「［窗口 17:00-20:00：门槛 150 / ROI<2.6 / 预算 120 元］」；`rounds.jsonl` 的 `rule` 记生效值 + 窗口；`--doctor` 逐窗口打印规则（例：`窗口 17:00-20:00：消耗>150 且 ROI<2.6 → 控 120 元 / 0.5 小时`）。
- 配置（本机 `qc-live/prod/targets.json` 已按用户口径落盘）：基础 2.6/200/200；**17:00-20:00 消耗>150 且 ROI<2.60 → 控 120 元/0.5h**；**20:00-24:00 消耗>200 且 ROI<2.60 → 控 200 元/0.5h**；窗口外（含 00:00-01:00）用基础值。
- `selftest.mjs` 新增 10 条窗口用例（17:30 控 120、16:59 不控、19:59/20:00 边界、21:00 控 200、23:59 在窗口、ROI 恰 2.6 不控、窗口外回落基础值），全部 37 条通过。

## 1.0.41

- **新增技能 `qianchuan-material-align`（素材上传对齐查验）**：纯离线核对、不碰浏览器。输入一张素材上传对齐表（日期 / 视频链接 / 达人昵称 / 带货产品 / 品牌），输出每行「已添加 / 未添加」，已添加的给出命中计划 ID、计划名称、添加时间。
  - **两个关键**：① 历史加投记录当数据库——newmat 每次跑完写的 `$QC_WORKDIR/newmat/records-<aavid>.csv`，`scripts/db.mjs build` 汇总成 `align/db.json`（去重口径：计划ID + 昵称 + 文案 + 发布时间）；② 判据是「抖音昵称 + 视频文案片段」是否命中，分五级：L1 文案前缀精确 / L2 片段包含 / L3 前 12 字兜底 / L4 LCS 相似度 ≥0.72 / L5 昵称不一致-文案命中，后三级在报表里标「建议抽查」。
  - `scripts/align.mjs check <对齐表.xlsx>` 输出三张表（核对结果 / 未添加清单 / 统计），支持 `--exclude=<时间前缀>` 剔除崩溃批次未提交记录、`--db` 指定库、`--records=DIR` 追加记录目录、`--sim` 调相似度阈值。
  - `scripts/xlsx.mjs` 是零依赖 xlsx 读写（自写 zip/CRC32 + sheet XML + styles），不引入第三方包；Excel 日期序列号自动转 `yyyy-mm-dd`。
  - 实测（2026-12-02，80 行 × 262 条记录）：`ALIGN rows=80 added=51 missing=29`，51 条全部走「文案前缀精确」，分产品 绷带水2.0 29/8、控油洁面 9/9、绷带油 13/10、绷带水乳2.0 0/2。
  - **口径边界**：结论是「有没有出现在我们的自动加投记录里」，不等于「素材弹窗里现在没有这张卡」——人工加过、或加投时已是选中态（脚本不重复点）的视频会落成「未添加」，要坐实需进弹窗逐张核对（属页面动作，单独授权）。
  - 明确不采用抖音作品ID（aweme_id）对齐千川素材ID——两套号，用户 2026-12-02 否决。

## 1.0.40

- **新增「净成交口径」设置（24 小时 / 1 小时）**：创编页营销目标卡片里 ROI 右侧是单选 `label.aurora-qc-radio-button-wrapper`（文本「1小时净成交金额」/「24小时净成交金额」，选中态 class 含 `-checked`，平台默认 1 小时）。`copy.mjs` 新增 `METRIC24`、`metricProbe()`、`ensureMetric24()`，在 `focusAndType(BUDGET_INPUT…)`（约 :361）之后默认强制切到 **24小时净成交金额**；要保留 1 小时时用 `QC_METRIC=1h`（日志记 `metric24 skip(1h)`）。切换用 CDP 真实鼠标，点后轮询 `-checked`，未生效最多重试 3 次（日志 `metric24-retry att=N`），最终失败抛「净成交口径没能切到「24小时净成交金额」」。按用户 2026-12-02 规则：**默认口径参考原计划**（看列表行退款优化周期），原计划是 1 小时就带 `QC_METRIC=1h`。
- **修「口径切不过去」真因：P3 火萤引导弹窗**：创编页 1–3s 内浮出的气泡（标题「24小时净成交优化目标已上线，让目标更贴近实际结算结果」，正文含综合营销ROI = 24小时净成交金额 ÷ 综合成本）压住营销目标卡片，把口径单选的鼠标点击吃掉，表现是连点多次仍 `metric24 fail`。该气泡在火萤组件 `firefly-react-content` 的 shadowRoot 内 `div.firefly-popper-content`，按钮 `div.firefly-content__button` 的 `textContent`=「我知道了」而 `innerText` 为空 → 只能按 `textContent` 匹配 + CDP 真实鼠标点。`ensureMetric24` 改为先 `dismissBubbles(page,0)`、`sleep(700)` 再探测。弹窗清单已在 `references/05-弹窗清单.md` 登记 P3。
- 实测（2026-12-02）：1883249743385620 → 新 1883433372929129（24 小时，`metric24 ok(clicked)`，素材共 83，ALL-EXIT=0，193.7s）；1882904543489368 → 新 1883434744412491（`metric24 ok(clicked)`，共 75，322.3s）；1883254024799275 → 新 1883435704379722（原计划 1 小时，`metric24 skip(1h)`，共 63，MAT-EXIT=0）。

## 1.0.39

- **修乘方日志核对第二步仍失败（`no-log-rows`）**：1.0.38 把详情页地址改对后，13:42:34 那笔控量页头能读到计划ID了，但 `plan-log.js` 在详情页里「点日志tab→等表格」写在一个 async evaluate 里，而点 tab 会让千川 SPA 换路由、销毁执行上下文 → `Runtime.evaluate` 直接卡到 20s 超时（探针复现：`CdpError: cdp 超时 20s：Runtime.evaluate`），12s 轮询拿不到结果，记为 `no-log-rows`。
- 改法：日志读取拆成**两段式**。新增 `expr/log-tab-click.js`（只点「日志」返回 `CLICKED`/`NO_TAB`，立即返回）与 `expr/log-rows.js`（纯读 `tbody tr`，不点击不等待，返回 `{url,hasOp,rows}`）；`hourly.mjs` 新增 `readLogRows(page)`：先读一次（可能已经在日志页），没有再点 tab、等 1.8s、再轮询 5s，最多 2 轮，然后才判失败。`verifyLog` 改为调用它（`hourly.mjs:341` 起）。
- 只读复核（2026-12-01 13:45）：复用巡航标签页导航到 `overall-prom/detail`，页头 2.8s 读到 `{"adId":"1865511384134871","uniqueId":"SHESYEA","name":"奢思雅官方旗舰店"}`，两段式读日志在 **8.4s** 拿到首行 `2026-12-01 13:42:36 新建 操作: 一键控量 控量预算: 200.00元 控量时长: 0.5小时 控量开始时间: 2026年12月01日 13时42分36秒`（对应 13:42:34 提交，+2s）。
- `expr/manifest.json` 登记 `log-rows`、`log-tab-click` 两条。

## 1.0.38

- **修「提交成功但日志核对不一致」误报（2026-12-01 11:41，乘方 200 元控量实际已生效）**：日志核对把详情页地址写死成 `https://qianchuan.jinritemai.com/uni-prom/detail?aavid=…&adId=…`，乘方的详情页在 `overall-prom/detail?aavid=…&adId=…&campaignType=1`；拿全域详情地址去开乘方计划落不到详情，页头没有「计划ID」→ 12s 超时报 `{"err":"no-detail-head"}`，告警文案变成「提交成功但日志核对不一致」。
- 改法：`assets/live-control/scripts/account-lib.mjs` 的 `detailUrl` 改为 entry 感知——`detailUrl(acct, adId)`，`acct.entry === 'square'` 用 `overall-prom/detail…&campaignType=1`，否则 `uni-prom/detail`；传字符串时按全域处理（兼容旧调用）。`hourly.mjs` 三个调用点（补计划名 :108、日志核对 :341、读最近控量 :439）改为传 `acct`。
- 只读复核（2026-12-01 11:46）：在 `overall-prom/detail` 上 `admap-head.js` 返回 `{"adId":"1865511384134871","uniqueId":"SHESYEA","name":"奢思雅官方旗舰店"}`；`plan-log.js` 首行即 `2026-12-01 11:41:07 新建 操作: 一键控量 控量预算: 200.00元 控量时长: 0.5小时 控量开始时间: 2026年12月01日 11时41分07秒`，与 `submittedAt` `2026-12-01T03:41:06.730Z` 相差 +0.27s，预算/时长/时间三项应全部通过。

## 1.0.37

- **修乘方（`overall-prom?campaignType=1`）一键控量全部提交失败**（2026-12-01 10:33:09 / 10:36:19 连续 3 次，10:36:30 已报 QQ+企业微信）：乘方的调控弹窗类名是 `aurora-qc-modal-wrap / aurora-qc-modal-confirm / aurora-qc-modal-body`，**不含 `ovui-modal`**，而注入片段只认 `.ovui-modal,[role=dialog]` → `dialog-open.js` 恒为 false，被判「弹窗没起来」；点 `+` 其实每次都成功。
- 做法：**全域片段一个都不动**（保留原脚本），为乘方单独做 15 份变体 `expr/<name>-sq.js`：dialog-open / fill / submit-dom / submit-rect / close-dialog / cancel-modal / dismiss-overlays / result / page-state / pause-info / pick / plus-rect / open-plus / row-state / row-mode；选择器统一补 `[class*="aurora-qc-modal"]`，遮罩补 `[class*="aurora-qc-modal-mask"]`，footer 补 `[class*="footer-"]`。
- **「一键调速」组类名也变了**：乘方在控量中/新样式下是 `div.liveSpeedContent-*`（内含 `div.title-*` 文字「一键调速」+ `iconPauseFilled`），旧选择器只认 `[class*="assistTask"]` → `pick.js` 的 `speedGroup()` 返回 null，`hasPlus/hasPause` 全 false，报 `code 3 no plus icon`。15 份变体的组查询统一追加 `[class*="liveSpeedContent"]`。
- **乘方弹窗是两段式**：先选「调控工具」卡片（一键调速 / 素材人群追投 / 搜索抢首屏），点「一键调速」后才出现「调控方式」单选与预算/时长输入。`fill-sq` 改为 async：先点工具卡片（文案以「一键调速」开头且含「额外付出预算」），轮询等 `[class*=radio-item]` 的「一键控量」，点选后再轮询等两个数字输入框，最后填预算/时长。
- **弹窗判定文案**：乘方弹窗里没有「调控方式」四个字（第一阶段只有「新建调控任务 / 调控工具」），所以 sq 变体一律用 `/调控方式|新建调控任务/`；`dismiss-overlays-sq` 的 BUSINESS 也加「新建调控任务」，避免把自己刚打开的弹窗关掉。
- `fill-sq` 的 okMode 放宽为 `/调控(总)?预算/`：乘方文案是「调控总预算」，「调控预算」只出现在解释句里。
- `result-sq` 提交后轮询最多 3.5s：乘方弹窗是 `aurora-qc-fade-leave` 淡出，900ms 时还在 DOM 里，旧逻辑会误报 `dialogGone=false`。
- `expr-util.mjs` 新增 `setExprVariant(v)` / `exprVariant()`：`expr(name)` 有变体时优先读 `<name>-<v>.js`，没有对应变体（如日志核对片段）自动回退基础文件。
- 接线：`hourly.mjs` 的 `pageFor(acct)` 按 `acct.entry === 'square'` 切 `sq`（读列表与提交两条路径都经过它）；`control.mjs` 新增 `--entry square`（选标签页优先 `/overall-prom/`，列表 URL 用 `listUrl({entry:'square'})`，否则会去 uni-prom 找行报 `NO_ROW`）。
- 真实提交验证（2026-12-01 11:09:48）：`control.mjs --entry square --aweme 奢思雅官方旗舰店 --budget 200` 走通「点 + → 弹窗已打开 → 点「一键调速」卡片 → 调控方式=一键控量 → 预算 200 / 0.5 小时 → DOM 点「提交」」，页面回 toast「操作成功」，行内变 ⏸，`暂停/停止控量` 弹窗读到控量时间 11:09:50 ~ 11:39:50、预算 200 元；`actions.jsonl` 记 `ok:true code:0 stage:done`。

## 1.0.36

- **修 `dismissBubbles` 关不掉火萤引导气泡**（用户 2026-12-01 08:16 批准）：旧实现按 `innerText` 匹配，而火萤气泡 `DIV.firefly-content__button` 的 `innerText` 为空、文字只在 `textContent` → 恒返回 `none`，气泡遮挡页面把后续点击吞掉。现改为遍历 `textContent`（含 `shadowRoot`）+ 取命中元素中面积最小者 + **CDP 真实鼠标点击**（JS `.click()` 对火萤无效），点完 700ms 复检并递归，最多 4 层。
- 影响面：只动 `assets/plan-copy/scripts/copy.mjs`（新增 `clickAt`，重写 `dismissBubbles`），5 处调用点不变。
- 实测样本（2026-12-01 07:54）：气泡文案「乘方支持查看 24 小时净成交指标啦！」，跳过 @(1640,202) 56×24、下一步 @(1696,202) 68×24，文字仅在 textContent。
## 1.0.35

- **新增 `assets/plan-copy/scripts/newmat.mjs`：投放中计划「达人新发布素材」自动加投**（用户 2026-11-30 需求，先在临时副本里做了多轮实测，确认后并入）。判据＝「添加视频」弹窗卡片上的 `createtime`（视频发布时间）落在近 N 天（默认 5）**且该卡未勾选**；超过窗口的未勾选素材不补，只计入 stale。
- 流程：只筛一次「投放中」并记录在投队列 → 逐条搜 ID（搜不到刷新一次，仍失败报异常）→ 详情抽屉 / 素材 / 自选素材 / 视频 / 添加视频 → 逐抖音号读卡片（签名稳定 + 滚动合并，防漏读）→ 勾选 → 切回「有勾选的那个号」再点一次「确定」→ 直接搜下一条 ID，不回列表、不重筛状态。
- 安全点：已勾选卡片（checkbox 或卡片 className）绝不二次点击；账号 tab 点击失败记 `TAB-FAIL` 跳过；CSV 只在勾选成功后写入；单条计划 180s 超时（`QC_PLAN_MS` 可调）；提交后弹窗没关直接报错；不自动处理任何未登记弹窗。
- 记录：`$QC_WORKDIR/newmat/records-<aavid>.csv`（UTF-8 BOM + CRLF，WPS 直接打开不乱码）、`run-*.log`、`state-<aavid>.json`（done + queue，断点续跑，`--force` 从头）。
- 用法：`node scripts/newmat.mjs scan|apply <aavid> [--days=5] [--max=N] [--plan=ID] [--force]`；`scan` 只读不提交，`apply` 才勾选并提交。
- 实测：41 条在投计划跑完，24 条有新素材，去重后 185 条素材 / 72 个抖音号；只读复验 8 号计划 40.2s、30 号计划 102.9s（平均 3.4s/账号）。
## 1.0.34
- **修「列表没找到该抖音号」误报（2026-11-30 15:55 事故）**：那一轮 `refreshList()` 的 `Page.reload` 后 15s 表格一直没画出来（`row-state` 未就绪），旧逻辑只打一行「继续按当前 DOM 读」就用残 DOM 一次性读列表 → `row-not-found：是否已解绑/改名？`，实际抖音号正常。四处改动，都在 `assets/live-control/scripts/hourly.mjs`：
  1. `refreshList()` 未就绪时**再刷新一次**（第二次最多等 12s），两次都不行才返回 false。
  2. 刷新未就绪时不再用一次性快照定论：改用已有的 `readRowOf(page, target, 12000)` 重读最多 12s，日志会打出「列表有几行、分别是哪些抖音号」。
  3. 原因码拆开：未就绪仍读不到 → `page-not-ready`（异常，带 `retryAt`，约 2 分钟后加跑一轮，同一目标最多加跑 3 次）；页面就绪但确实没有该行 → `row-not-found`（异常）。不再把「页面没好」写成「抖音号解绑」。
  4. 整点播报的「异常 N 条」后面补类型明细，如 `异常 1 条（page-not-ready×1）`；异常轮次本来就会即时推送，不受 `--report-all` 影响。
- 顺带：`errors.jsonl` 的写入加 `!DRY` 保护，`--once --dry-run` 不再污染异常记录（此前只保护了 rounds/heartbeat）。

## 1.0.33

- **新计划名后缀默认改为「当天日期」（用户 2026-11-30 要求）**：capture.mjs 的第 5 参后缀以前不传就写死 1124，现在不传则用当天 MMDD（如 11-30 → 1130）。
- 同时修一处命名边界：计划名以单横线日期结尾（如 xx-1121）时，旧逻辑拼成 xx-1121--1130，现在会正确替换成 xx--1130。

## 1.0.32

- **复制计划支持「只勾原计划素材」（--only，用户 2026-11-30 批准要实现并实测）**：原计划手动挑过素材的计划，复制时不再无脑全选各抖音号主页视频，改为只勾原计划里那几条。
- **capture.mjs**：同一次详情访问里新增素材清单抓取，写入 params.materialsList（每条含 素材ID、文案、抖音号名、抖音号ID），自动翻页；新增 --deleted，可把计划状态筛成「已删除」后取证（键盘选状态：点开状态框 → 6 次 ↓ → 回车）。
- **pick-all.mjs**：pickAllOnTarget 增加 onlyIds/onlyRows。匹配顺序＝先按抖音号收窄到该号的白名单，再按文案命中卡片；同账号同文案的重复素材按用户选的方案全部勾选（可能比原计划多 1~2 条）；缺料只打 ONLY-MISSING 日志，随后照常点「确定」提交，不取消。全选路径（不带 --only）行为未改。
- **copy.mjs**：materials 增加第 5 参 only（或 --only），cmdAll 支持 --only 透传；result 日志新增 only 字段（want/matched/missing/clicked）。
- 实测（干跑不提交）：计划 1883249743385620（12 个抖音号、55 条素材）want 55、matched 55、missing 0、clicked 55，且 12 个号没有一个回退到全量名单。

## 1.0.31

- **标签页复用加固（2026-11-30 空白页事故）**：`ensureTabFor()` 找不到列表页时，先复用「同 aavid 的千川页」并 `Page.navigate` 到列表（最多等 8s），只有同账号一个页都没有才 `createTab`。背景：11-30 该标签页渲染进程卡死，`createTab` 每轮失败新建一个 url 为空的空白页，一小时堆到 61 个，且后续轮次继续在死页上 `switch-failed`。现在不会再堆积，且只复用同 aavid，不抢其他账号标签页。
- 顺带删除 `page.tabId` 赋值（`hit ? hit.id : page.tabId`），全仓库无任何引用，且新建分支里赋的是错误值。

## 1.0.30

- **整点播报不再补发停机期间的积压（2026-11-27 发现）**：巡航暂停一夜后重启，`flushDueDigests()` 把 1–7 点的 7 条「0 轮」警示一次性全部推给用户，造成刷屏。现在只补最近 2 个整点，更早的直接跳过并写日志「整点播报：跳过错过的 N 个整点（停机过久，不补发）」。
- 说明：留存该逻辑是为了防止「夜间停机 → 早上开机」时刷屏，正常连续运行的整点播报行为不变。

## 1.0.29

- **按名搜新计划：搜不到就刷新一次再搜，仍搜不到直接报异常（用户 2026-11-26 明确要求）**：`searchByName` 只做「输名 → 回车 → 等结果」一次；没出现才 `location.reload()` 一次，刷新后重新注入再搜一次；第二次仍没有就返回失败，由 `cmdAll` 直接抛错，不额外重试、不猜最新计划，避免白等。
- 本版本在 1.0.28 基础上仅此一处改动；原 1.0.29 的 only 模式（只勾原计划素材）已按用户要求丢弃，不在本版本内。

## 1.0.25

- **删除流程去掉额外截图（用户 2026-11-26 明确要求）**：只保留「搜到唯一计划行 → 停 1.5s → 二次校验计划行 → 点操作列删除 → 弹窗里点确定」，不再生成行/按钮描红图与弹窗图，确认图仍只有 confirm 那一步的单条计划截图。
## 1.0.24

- **删除/确认只认「计划行」，排除素材行（2026-11-26 发现）**：计划详情页的「素材」列表里每行也有一个「删除」；若标签停在计划详情（素材 tab）而不是计划列表，按文字「删除」的旧选择器会命中素材行。现在删除前校验与目标行查找都要求该行同时含「每日预算」且不含「素材ID」（confirm 取行同理），不满足即报错退出，不点任何按钮。
## 1.0.23

- **删除前留证 + 加载等待（用户 2026-11-26 要求）**：delete 子命令唯一命中后停 1.5s，并二次校验「列表里只有 1 行且该行含目标计划 ID」才继续；点「删除」前把目标行与行内「删除」按钮描红截图（qc/delete-btn-<计划ID>.png），弹窗「确定要删除计划吗？」出现后再截 qc/delete-modal-<计划ID>.png，两处都会打印 DELETE-SHOT / DELETE-MODAL，方便直接下发留证。
- **confirm 不再重复搜索 ID**：进页面先 Esc + 关闭残留抽屉/弹窗；若当前列表已是「唯一命中该 ID」状态（刚跑过 capture），直接截图出确认单，不再二次搜 ID。
- **按计划名搜新计划失败会刷新重搜**：searchByName 每轮 3 次、共 3 轮，轮间 location.reload() 后重新注入并重搜；cmdAll 外层重试 12 → 3 次，避免发布后空转十几分钟。
## 1.0.22

- **复制与巡航物理隔离（用户 2026-11-26 决定，方案 D）**：复制技能改用**独立的浏览器实例** —— 端口 `9223`、profile `%USERPROFILE%\qc-chrome-copy`，与巡航的 `9222` / `%USERPROFILE%\qc-chrome` 完全分开，两边标签页不再互相抢。
- 新增 `assets/plan-copy/scripts/start-qc-copy.cmd`（纯 ASCII + CRLF）：双击启动 9223 实例并打开千川登录页；首次需要在这个窗口单独登录一次，登录态存在 `qc-chrome-copy` 里。
- `cdp-lib.mjs` 端口改为惰性读取 `QC_CDP_PORT`（默认 9222），并新增导出 `cdpPort()`；连不上时的报错会按端口提示到底该双击哪个启动器。
- 所有 plan-copy 入口脚本（`copy.mjs`、`capture.mjs`、`readmat.mjs`、`pick-all.mjs`、`cdp.mjs`）默认 `QC_CDP_PORT=9223`，巡航脚本不设该变量、继续走 9222。可用同名环境变量覆盖。
- 文档：`SKILL.md` 前置检查/脚本表、`references/04-浏览器会话.md`、`references/01-完整操作手册.md` 同步为「双实例」说明。
## 1.0.21

- **`copy.mjs` 落盘根目录可配置（修硬编码作者路径）**：原第 11 行写死 `const W = 'C:/Users/admin/Documents/deepseek-harness/default-workspace'`，确认单（`qc/confirm/<计划ID>.json`）与删除前截图（`qc/confirm-<计划ID>.png`）只能写到这台机器这个目录 —— 换会话/换工作区就必然跨沙箱，每次 confirm/delete 弹一次授权；对 npm 用户则是「往不存在的 `C:\Users\admin` 写文件」。现改为 `const W = process.env.QC_WORKDIR || process.cwd()`：默认落在当前工作目录，需要固定位置时用 `QC_WORKDIR` 指定。**confirm 与 delete 必须在同一 QC_WORKDIR 下运行**，否则按「没有确认单」安全拒绝。
- **文档**：`SKILL.md` 第 6 节补登 `scripts/readmat.mjs`（1.0.20 新增但未登记），并新增「落盘位置」说明。
- 说明：1.0.19（素材滚动补选、修 `Page.navigate` 漏传 `aavid` 导致发布后空转 40s+）与 1.0.20（发布后 2s 轮询按名搜新计划）此前只提交未发版，本次随 1.0.21 一并发布。
## 1.0.20

- copy.mjs all：发布成功后不再固定 sleep(10000)，改为延迟 0.8s 就打开列表按计划名搜索；未出现则 2s 后重搜，最多 12 次（首次等 8s、后续 5s），新计划一出现立刻进详情加素材。用户 2026-11-25：越快越好，等待只用于扛网络/加载延迟。

## 1.0.19

- pick-all.mjs：素材勾选补全。旧版每张卡只取一次坐标，取不到（弹窗第二屏/横向滚动区外的卡）就直接记 skipped 跳过——14 个抖音号主页共 135 张卡，实际只勾到 110。新版改成多轮：点完视口内的卡 → 把素材弹窗的滚动容器往前推一屏 → 再点新露出来的卡，最多 10 轮，直到没有待点卡；仍点不到的会带 chainInfo 记进 skipped 并如实汇报。根因是「没有滚动/翻页这一步」，不是选择逻辑本身。
- copy.mjs：创编后立刻找新计划。旧版 Page.navigate { url: listUrl } 漏传 aavid，URL 成了函数对象，CDP 每次都回 -32602 Invalid parameters，然后 sleep(8000)，5 次循环空转 40s+（用户看到的「发布后停很久」）。新版修正为 listUrl(aavid) 并改为：发布成功 → 等 10s → 打开列表 → 按计划名搜索（命中唯一一行且含计划名）→ 从该行读 ID → 直接进详情加素材；搜索最多 3 次，失败才退回列表首行。all 子命令看门狗上限同时放宽到 900s（素材阶段本身约 90s）。
- 验证：node --check 两个文件通过；materials 重跑后逐号 delta 之和需等于页面「共N个视频」。

## 1.0.18

- **修 `pick-all.mjs` 补点 = 取消勾选（真缺陷）**：旧版选卡只等 260ms 读「已选择 N/200」，计数没涨就再点一次同一张卡——而卡片是**开关式复选框**，二次点击等于**取消勾选**，于是出现「勾好了又取消」。新版新增单卡状态探针 `isSel(id)`（1=已选中 / 0=明确未选中 / -1=判断不出）：点前已选中的直接跳过（`already`），点完只对**明确仍未选中**的补一次，判断不出的记进 `unknown[]`、**不再盲点**；每号日志新增 `clicked/already/unknown` 三项，出问题能一眼看出是哪张卡没勾上。
- 计数 `已选择 N/200` 继续用于每号前后对比（`before/after/delta`），但**不再作为是否补点的依据**。
## 1.0.17

- **修正标准链路脚本对照表的 2 处参数错误**（纯文档）：① `delete` 实际签名是 `copy.mjs delete <aavid> <计划ID> <确认单TOKEN>`（`copy.mjs:187`），缺 TOKEN 或单/计划/时效/截图任一不符都会被确认单闸门直接拒绝；② `capture.mjs` 第 5 参数 `[后缀]` 不传时默认硬编码 `1124`（`capture.mjs:7`），不是“沿用原名”、也不是“当天日期”，要建当天计划必须显式传（如 `1125`）。
- **补注 `create` 内含发布**：`copy.mjs create` 在重建完成后会自动 `await cmdPublish()`（`copy.mjs:449-453`）再回列表抓新计划 ID，因此链路里不单列「发布」步骤。
## 1.0.16

- **工作守则分层进技能包**：`assets/plan-copy/SKILL.md` 顶部新增「最高级铁律 3 条（截图+分析+尝试处理 3 分钟封顶 / 严禁绕过脚本流程 / 改动要申请）→ 计划复制常规原则（搜 ID 次数不写死、11 步标准链路、新建后立即搜新名加素材、「确定」= 终点禁止后续动作）→ 标准链路脚本对照表 → 已知脚本缺陷（非守则）」。原 `## 3. 铁律清单`（17 条实现戒律）保留，标注「冲突时以顶部 3 条为准」。
- **`capture.mjs` 计划名剥离平台标签**：`[扶持中]/[已暂停]/[投放中]/[已删除]/[审核中]/[删除中]` 前缀不再带进计划名（旧版对带标签的行会报 `noname`）；名称元素定位改为 `innerText === raw || innerText === name` 双条件，已剥离的行同样命中。
## 1.0.15

- **修 dry-run 污染线上状态（真事故）**：`hourly.mjs --once --dry-run` 会往 `rounds.jsonl` 追加一条 `round:1` 记录，并把 `heartbeat.json` 覆盖成 `pid=本次进程, nextRound=0` —— 12:16 的回归测试就这么干了，看门狗 12:23 报了一次「🚨 巡航可能卡住」（**误报**）。现在 dry-run 完全不写心跳、不写 rounds（`writeHeartbeat` 首行 `if (DRY) return`；rounds 写入加 `if (!DRY)`），收尾日志也改成「完成（dry-run：不写 rounds/heartbeat…）」。已清理被污染的那条记录（`rounds.jsonl.bak-20261125-1226` 留底），心跳已按第 12 轮真实值恢复。
- 复测：dry-run 前后 `rounds.jsonl` 452 行不变、`heartbeat.json` mtime 不变。
## 1.0.14

- **统一浏览器启动器**：两个技能的 `scripts/start-qc.cmd` 现在逐字节相同 —— 先探 9222（已开则直接返回）→ 优先 Chrome、找不到再退 Edge → profile 统一 `%USERPROFILE%\qc-chrome` → 打开 `/login` 并等端口就绪（最多 40s）。修掉 live-control 旧启动器「打开 overall-prom 又不等待端口」的错位；仍是纯 ASCII + CRLF，双击不会闪退。
- **文档去绝对路径**：plan-copy 的 `references/01-完整操作手册.md`、`references/04-浏览器会话.md` 里 `F:\AI办公\qc\...` 全部改成相对路径 / `%USERPROFILE%\qc-chrome`，换机器不再错。
- **`cdp.mjs` 顶部加分工注释**：它是 plan-copy 的**手动批处理执行器**（`node cdp.mjs batch.json`），与 live-control 的 `cdp-lib.mjs`（巡航库）分工不同、不互相 import —— 防止以后被当成死代码删掉。
- **新增 `assets/live-control/scripts/expr/manifest.json`**：21 个页面注入片段的用途、调用方、`{{占位符}}` 索引；新增片段请在此登记。
## 1.0.13

- **再修看门狗误报（整点播报导致的）**：心跳里的 `nextAt` 可能是「醒来发整点播报」的时刻（00:00），发完播报后进程继续睡到 00:15，但心跳没更新 → 看门狗在 00:03 判 `heartbeat-stale` 误报。两处修：① 看门狗改为**优先看 `nextRound`**（真正的下一轮时间），只有没有 `nextRound` 时才退回 `nextAt`；② `hourly.mjs` 发完整点播报后立即重写心跳（`nextAt = nextRound = 下一轮`）。
- 验证：`{"ok":true}`；模拟 `nextRound` 已过 → 正常报 `heartbeat-stale`。

## 1.0.12

- **修看门狗误报（关键）**：原判据「心跳超过 6 分钟没更新 = 卡死」在正常节奏下必然误报 —— 巡航两轮之间最长 15 分钟（节点 :15/:30/:45/:55），每两轮之间都会报一次「🚨 巡航可能卡住」。现改为**只看心跳里自己写的下一轮时间**：`now > nextAt + 宽限`（默认 3 分钟，`--grace-min` 可调）才判卡死；没有 `nextAt` 时才退回按 `--stale-min` 判。告警文案也改成「已过下一轮时间 N 分钟仍未出现新心跳」。
- 验证：心跳 `nextAt` 在未来 → `{"ok":true}`；`nextAt` 已过 15 分钟 → 正常报 `heartbeat-stale`。

## 1.0.11

- **看门狗（watchdog.mjs，新）**：独立进程，每 60 秒查三件事 —— ① 心跳文件 `heartbeat.json` 是否新鲜（超过 6 分钟没更新 / 超过 `nextAt` 判定卡死）；② `supervisor.pid` / `watch.pid` 是否还活着；③ CDP 9222 是否连得上。发现问题立即推 **QQ + 企业微信**（同一故障 30 分钟内只推一次），能把守夜进程拉起来就自动拉起，恢复后再推一条「已恢复」。窗口外不检查、不打扰。
- **整点播报**：`hourly.mjs` 默认开启，每个整点（09:00、10:00…）推一条「X点播报」：本小时轮次数与时间点、最后一次的小时消耗/净成交/ROI/判定、本小时控量次数与结果、异常条数。**整点没收到播报 = 巡航掉线**，与看门狗互为兜底。`--no-digest` 可关闭。
- **开工 与 收工日报**：守夜进程每个窗口只推一次「已开工（窗口 07:00 ~ 次日 01:00）」；`--until` 到点收工前推「收工日报」（本次轮次数、控量成功/失败、异常条数、下一窗口时间）。
- 心跳由 `hourly.mjs` 每轮写入（含下一轮预计时间），看门狗据此判断是否卡死；`daily-supervisor.mjs` 负责拉起并每 2 分钟确认看门狗存活。
- 调试：`node hourly.mjs --digest-now --no-send` 只渲染上个小时播报；`node watchdog.mjs --once` 只检查一次并打印结果。

## 1.0.10

- **计划复制·批量跑通**：新增 `assets/plan-copy/scripts/capture.mjs`（按 ID 搜索 → 详情页抓抖音号/素材/ROI/预算/商品 → 生成 `qc/params-<原ID>.json`）。抖音号解析只取在投行（过滤「已删除」「无抖音号（仅含商城流量）」与计划行），aweme ID 支持 `_`/`.` 字符，修掉漏号与误取商品 ID。
- **发布后不再误判失败**：`copy.mjs` 的 `publish` 捕获 `Inspected target navigated or closed`（页面跳转导致 CDP target 失效），`all` 改为**重新导航列表并按首行计划名核验**新计划 ID，不再读旧标签页 DOM（旧页常残留搜索过滤后的空结果）。
- **素材弹层落位修复**：`addMaterialsViaDrawer` 先轮询 ≤18s 等「添加视频」弹层从右侧滑入落位，只有真在视口外才关标签重开（`reopen-tab`）重试一次，避免误重开与首次 0 选。
- `pick-all.mjs` 同步到最新版（同 itemid 多副本时只取 `elementFromPoint` 命中的坐标）。
- 文档：`assets/plan-copy/SKILL.md` 增加 capture/copy/notify-media 脚本说明与「抓参数→确认→删除→重建」四步命令、自动化要点。

## 1.0.9

- **巡航单实例锁（安全）**：`hourly.mjs --watch` 启动时写 `<QC_HOME>/watch.pid`，发现已有存活的巡航进程就直接退出（code 4）并提示，避免「开机自启的巡航」和「手动启动的巡航」同时提交造成重复控量。进程退出时自动清理锁文件；确认旧进程已死可手工删除该文件。
- **每日窗口守夜（新）**：新增 `assets/live-control/scripts/daily-supervisor.mjs` —— 每天 `07:00` 开始、次日 `01:00` 收工：窗口内拉起 `hourly.mjs --watch --until 01:00`，窗口外睡到下一个开始时间（**不刷新页面、不读数据、不提交动作**）；巡航非 0 退出且仍在窗口内则 5 分钟后重拉。`--plan` 只打印当前判定；`--start / --end` 自定义窗口；`QC_HOME / QC_HOURLY` 可覆盖数据目录与脚本路径。用 `supervisor.pid` 记账。
- **收尾轮**：原来最后一个节点（:55）之后若下一个节点已越过收工时间就直接退出，实际常常 `00:55` 就收工。现在若离收工还有 > 90 秒，会在**收工前 45 秒补跑一轮**，窗口真正跑到 `01:00`。
- **开机自启模板随包发布**：`assets/live-control/autostart/` 提供 `start-cruise.cmd` / `stop-cruise.cmd` / `qc-cruise-autostart.vbs`（登录自启：先确保调试 Chrome 9222，再起守夜；`QC_BASE` 指定插件目录，`QC_NODE` 指定 node）。`stop-cruise.cmd` 先杀守夜再杀巡航，避免守夜 5 分钟后又把巡航拉起来。
- 守夜对**正常退出（退出码 0）**不再记成「异常退出」：窗口内正常退出的等待 60 秒再起，已到收工点的直接睡到下一个开始时间。

## 1.0.8

- **判定顺序修正（重要）**：原来看到行上不是「+」（⏸ 或找不到一键调速组）就先去点弹窗、查日志、报异常，**没有先算这小时该不该控**。现在固定为「刷新 → 读数据 → 先算要不要动」：未在投 / 没花钱 / 小时消耗未超过 `minCost` / ROI 达标一律就此结束，绝不为「看看是不是在控量」去点弹窗查日志。修掉 2026-11-20 16:15 那轮「消耗仅 83.17 元（门槛 200）却排查后报异常轮空」。
- **修复「刷新后没找到该行」根因**：`cdp-lib.mjs` 的 `page.url` 是**连接时的快照**，导航后仍返回旧值，而 watch 整轮复用同一连接。读完日志导航回列表时它仍写着列表页，`refreshList` 误判「已在列表」直接 reload，结果 reload 的其实是详情页 → 15s 等不到行 → 误报异常。现在新增 `page.href()`（实时 `location.href`）；`refreshList` 用实时 `location.pathname` 判定并等待真正回到列表；`readRecentControl` 读完日志必须等回到列表才返回；`readRowOf` 改为最多重试 10s，读不到时打印当前页面路径与列表里的行，便于自证。
- **排查规则写进代码（最高优先级）**：新增 `resolveState()` —— 遇到「列表不是 +」按顺序执行：① 截图留证（`<QC_HOME>/shots/`）→ ② 日志逻辑自查 → ③ 刷新重读 → ④ 循环最多 170s 尽量解决 → ⑤ 仍查不清才报异常。异常文案带截图路径，并在 `errors.jsonl` 记录 `kind / msg / shot / evidence`，不再「一看不对就报异常轮空」。
- **控量中调度**：读到控量结束时间后按「结束 + 1 分钟」加跑一轮；若某个节点（:15/:30/:45/:55）落在「结束前 150s ~ 结束后 20s」，一律挪到「结束 + 60s」，不再卡在结束那一秒巡航。

## 1.0.7

- **计划复制**：`copy.mjs` 增加**删除前确认单**（`confirm` 子命令 + 令牌校验），没有确认单 `delete` 拒绝执行；新增 `notify-media.mjs`，删除前截图自动推 **QQ 官方机器人 + 企业微信**（三行格式：`【删除前确认】` + 名称 + ID）；`pick-all.mjs` 改为按抖音号轮询、取消失败重试，修掉「卡片已渲染但已选为 0」的漏选。
- **CDP 层**：`cdp-lib.mjs` 的 `page` 带 `id`，报错时附带页面标题/URL 上下文，多标签页排查不再靠猜。
- 巡航部分（`live-control`）与 1.0.5 逐字节一致，本次未改动。

## 1.0.5

- 修复**「控量中」误判根源**：定位「一键调速」组时原来会「退回第一个含图标的组」，而「素材/人群追投」组也有同款 `iconpark-icon`（含 ⏸ 样式），退到那一组就会把「素材追投」当成「控量中」，点开还弹不出控量弹窗（`DIALOG_NOT_FOUND`）。现在四个表达式（`row-state` / `pause-info` / `pick` / `open-plus`）**不再兜底**：必须命中「一键调速」文案或 `.interfere-tool-wrapper`，且组内不含素材/人群/搜索字样；定位不到一律判 `unknown`，绝不当成控量中。
- 新增**控量中闭环排查**（`resolvePause`）：显示 ⏸ 时先点开读「控量时间 起 ~ 止」；读不到就**查日志**最近一条「一键控量」是否仍在有效期内（开始时间 + 时长）→ 有效则按日志给出的结束时间处理并加跑；日志也不闭环就**强制刷新列表重读**，排查是否看错组；刷新后没有 ⏸ 则回到正常判定（该控就控，不再白轮空）；**3 分钟**仍查不清才记异常并推送 ⚠️。
- 判定顺序整理：刷新 → 读数据 → 分组判定（standby / 行缺失 / 控量中 / 组未知 / 未在投 / 无 ad_id / 无消耗 / 规则判定），「一键调速」组刷新后仍找不到才报 `no-speed-group`。
- 抽公共函数 `refreshList()`：所有刷新（每轮强制刷新、控量中排查、组未知重读）走同一入口，保证「等 timeOrigin 变化 + 等图标就绪」不被绕过。


## 1.0.4

- 修复**提交控量点空**：选定「一键控量」后平台会重新排版弹窗，实测「提交」按钮下移约 55px，原实现只测一次坐标，点击落空后整轮被判定失败。现在提交前先等按钮坐标连续两次稳定（间隔 350ms，最多约 4s），并**优先用 DOM `click()` 点「提交」按钮**，真实鼠标坐标仅作兜底（窗口尺寸、缩放、滚动都不再影响）。
- 提交结果改为**多信号确认**：点击后轮询 8 秒，弹窗消失 / 成功 toast / 列表行变⏸ 任一即判成功；都不满足且行仍是「+」才算失败，随后用新的定位**重试 1 次**（重试前复核行上没有⏸，绝不重复提交）。
- 提交失败不再白等到下一个节点：**3 分钟后自动加跑一轮**，通知里写明重试时刻；同一目标连续失败 2 次改为推送「需人工介入」并停止自动重试。
- 修复**「控量中」误判**：一键调速组的类名在不同状态下会变（`.interfere-tool-wrapper` / `.assist-task`），原来找不到组就当成「控量中」，导致控量早已结束仍连续轮空。现在按组内「一键调速」文案 + 图标（`oc-icon-plus` / `iconPauseFilled`）判定，找不到组记为 `unknown` 异常；并从控量弹窗读出真实结束时间，**结束后自动加跑一轮**。
- 新增**逻辑自查**：每轮检查矛盾项（判定要控但显示控量中、判定要控但行不在投）、控量结束时间已过期、读不到控量弹窗等，命中的一律在通知标题前加「⚠️【异常】」并逐条列出，异常轮即使没开 `--report-all` 也会推送。
- 新增 `--report-all`（每轮结果都推送，含轮空）与 `--until HH:MM`（跑到指定时刻自动收工并推送「已收工」）。
- 新增`assets/plan-copy/scripts/copy.mjs`（乘方计划秒级重建：`search / verify / delete / create / materials / publish` 子命令，全部 DOM 点击 + 封闭 shadow DOM 兜底，`click <文字>` 可单独探测按钮所在层）。
- 提交链路会记录点击方式、行状态与日志核对结果（`actions.jsonl` 增加 `clickedAt.how / rowMode / retried`）。


## 1.0.3

- 版本号顺延重发：1.0.2 首次推送时被 npm 标记为「暂存（staged）」版本，无法覆盖发布，内容与 1.0.2 完全一致，仅版本号 +1。
- 发布通道改回 npm CLI（`npm publish`），不再用裸 registry PUT，避免出现暂存版本。

## 1.0.2

- 新增**小时消耗门槛**：本小时消耗必须**超过** `minCost`（默认 200 元，等于 200 也不控）才进入净成交 ROI 判定；花得少的时候控量只是白占一次控量窗口。三层覆盖照旧可改。
- 修复**分时数据漏计划**：`statQuery` 不传 `ad_id` 条件时，每天每小时只回一行主计划，其余计划被合并进 `ad_id: null` 的汇总行（值为 0），导致同一账号另一条产品线的计划被误判成「本小时 0 消耗、没花钱」。现在按该账号下目标的 adId 显式过滤（`ad_id IN (...)`），一条计划一行。
- 修复**投放状态误判**：已暂停的行常同时带「有效投放中」这类诊断字样，原来会被当成在投；改为命中「投放中」且不含「已暂停 / 未开播 / 审核中 / 预算不足 / 已结束」。
- 跨账号同名抖音号不再默认拦截：按用户指定的「一个直播间同一时间只在一个账号投放」处理，仅在该抖音号同时出现在多个账号时提示，不阻断。
- 文档与默认配置同步（`config.rules.json`、`references/01`、`references/04`、`SKILL.md`、`README`、`docs/DETAIL.md`）。

## 1.0.1

- 修复：埋点写入失败（例如数据目录无写权限）会抛出异常并中断 `--watch` 巡航，现在只告警、不打断本轮与后续轮次。

## 1.0.0

首次以 `dsh-qianchuan-toolkit` 发布：把原先的两个独立插件合成一个包，注册两个技能。

### qianchuan-live-control

- 判定口径改为**自然小时**：节点 :15/:30/:45/:55，读分时接口（`statQuery`），不再用「累计值差量」。
- 触发条件：当前小时净成交 ROI < 2.40 且已有消耗；消耗为 0 不控。
- 一键控量预算默认 200 元，时长固定 0.5 小时（平台限制）。
- 控量中轮空并读取结束时间，结束后 1 分钟加插一轮。
- 多账号：一个账号一个标签页，按 URL 复用；全域投放与乘方两条产品线表头自适应。
- 同名抖音号跨账号判别 + `standby/primary` 人工指定。
- 提交后回读计划日志核对预算 / 时长 / 开始时间。
- 通知改为只报异常（提交失败、日志不一致、账号/页面失败、读数据失败、跨账号歧义），默认只写本地文件。
- 新增清单 CLI（`targets.mjs`）、`--doctor`、分阶段耗时埋点与看门狗。
- 删除首批实现里的差量法脚本（`cruise.mjs` / `watch.mjs` / `cdp.mjs`）。

### qianchuan-plan-copy

- 原样并入（版本 1.0.0 的内容），脚本与参考资料未改。

### 注意

- 本版本**不兼容**旧 `qianchuan-live-control` 0.1.x 的配置：旧 `config.rules.json` 里的 `cruise`/`rule`/`safety` 段不再生效，改用 `targets.json`。