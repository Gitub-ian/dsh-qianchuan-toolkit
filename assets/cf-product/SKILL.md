# 千川乘方「推商品」技能包（计划复制 / 补素材 / 素材核对 / 定点补素材）

> **操作前先读 `references/00-乘方操作手册.md`**——完整操作手册（铁律 / 开工闸门 / 决策树 / 命令表 / 故障速查 / 原因码）。模型照着手册执行，**不得偏离**；本 SKILL.md 与手册冲突时，以手册为准。

## 最高原则（铁律 · 任何模型使用本插件都必须遵守 · 违反即事故）

1. **只走脚本**：本技能写明的脚本与子命令是唯一合法路径；脚本没定义的步骤一律不做。
2. **禁止自己发挥**：不得自写探针/替代脚本，不得手工拼步骤、手工点页面、手工搜计划，不得并行开第二条任务「省时间」。
3. **一次一条**：复制计划必须一条走完整链路（capture → confirm → 用户确认 → delete → all），跑完汇报后再开下一条。
4. **卡住就截图 + 分析 + 尝试处理，3 分钟封顶**：3 分钟未解决立即停手反馈异常，附截图、报错原文、卡在哪一步、已做的动作；禁止连续试错、反复开弹窗、反复点同一批按钮。
5. **任何偏离先报批**：改参数、改步骤、改选择方式、改脚本，都必须先讲清楚并经用户同意；未经允许不得改脚本。
6. **不得用「省时间」「我觉得更快」作为绕过脚本的理由**；判断不了就停下来问，不许猜。

## 四个功能（一个技能装四件事）

| 功能 | 用户怎么说 | 主脚本 | 看哪一节 |
|---|---|---|---|
| 计划复制 | 复制这条计划 / 重建计划 / 改 ROI 后复制 / 批量复制 | `copy.mjs`（search/confirm/delete/all/materials）、`batch-copy.mjs` | 第 2 节「六阶段流程」 |
| 补素材 | 新素材添加 / 把新发布的视频补进在投计划 | `newmat.mjs scan\|apply` | 「新发布素材自动加投」 |
| 素材核对 | 这条视频加了没 / 对齐表查一下 / 素材有没有漏加 | `align.mjs` + `db.mjs`（读素材库表单） | 「素材核对」 |
| 定点补素材 | 按这张表补素材 / 定点补素材 / 对齐表里有几条没加，补一下 | `align-add.mjs`（report\|plan\|apply\|back） | 「定点补素材」 |

四个功能共用一套浏览器会话（9223）、同一个工作目录（`QC_WORKDIR`，默认当前目录）：加投流水写 `$QC_WORKDIR/newmat/`，素材库/白名单/报表写 `$QC_WORKDIR/align/`，确认单与截图写 `$QC_WORKDIR/qc/`。

## 素材生产线总览（四条路径怎么选）

这四条是同一件事的四个环节，共用同一批数据（`align/matlib/` 素材库、`align/plans-live-*.json` 在投清单、`align/whitelist-*.json` 黑/白口径、`qc/links-cache.json` 短链缓存）和同一套判据（`scripts/selrule.mjs`）。**口径只在这四处改，四条路径同时生效，不要在某一路另写一套。**

| 你要干的事 | 走哪条 | 动页面吗 | 细节 |
|---|---|---|---|
| 复制一条在投计划（改 ROI / 换素材后重建） | `copy.mjs` / `batch-copy.sh` | 动 | 本文「六阶段流程」 |
| 某达人近期发的新素材补进在投计划 | `newmat.mjs apply` | 动 | 本文「新发布素材自动加投」 |
| 核对一批视频到底加没加 | `snapshot.mjs` + `db.mjs` + `align.mjs` / `align-links.mjs` | 不动 | 本文「素材核对」 |
| 给一张素材上传对齐表，把没加的补上并回写 | `align-add.mjs` | 动（第 3 步 apply） | `references/08-定点补素材.md` |
## 三个表单（数据文件）

| 表单 | 谁产生 | 落在哪 | 用途 |
|---|---|---|---|
| 素材数据表 | 用户从千川导出 `.xlsx` | 用户给路径 | `whitelist.mjs build` 的输入（素材ID / 创建时间 / 视频名称 / ROI / 消耗） |
| 白名单表单 | `whitelist.mjs build` | `align/whitelist-<日期>.json` | 复制时只勾「白名单命中 或 近 7 天发布」的素材 |
| 素材库表单（在投素材库） | `copy.mjs`（复制成功写入新计划全量）＋ `newmat.mjs`（补素材时自动全量重刷）＋ `align-add.mjs`（定点补素材回读刷新；任何素材变动动作都必须实时更新） | `align/matlib/plan-<计划ID>.json` → `matlib-xlsx.mjs` 导 `素材库表单-<日期>.xlsx` | 核对「这条视频是否已在某条在投计划里」；收录用户手工加进计划的素材 |

> **素材库表单必须跟补素材同步更新（1.1.0+）**：`newmat.mjs` 每读完一个抖音号的卡片，就把该计划**全部卡片**（视频ID / 抖音号UID / 标题 / 发布时间 / 是否已勾选）覆盖写进 `align/matlib/plan-<id>.json`，并按视频ID与上一版比对打印 `LIB-SYNC … added= removed=`。写的是全量集合而不是「本次补的几条」，所以用户手工加/删的素材也会同步（自动 prune）。导表：`node scripts/matlib-xlsx.mjs`。**1.1.6 起复制成功那次写的是页面真实勾选态**（勾选失败的卡记 0），不再把「打算勾」当「已勾」——8 号那批计划自报 23、实际 6 的根因即此。补素材扫描加 `--skip-file=<清单>`（每行一个计划 ID）可整条跳过刚复制的计划。

## 少搜索的复制链路（1.1.2+）

用户 2026-12-04 定：同一条计划不要反复搜。一次复制全程只搜 **2 次**：原计划 1 次、新计划名 1 次。

| 阶段 | 行为 | 日志标记 |
|---|---|---|
| capture | 搜 ID → 开详情抽屉读参数 → 关抽屉，**页面停在这一行** | `nav-done` / `search-hit` |
| confirm | **不再搜索**，只校验当前行 + 截图 + 出 TOKEN | `confirm-reuse skip-extra-search` |
| delete | **同一界面直接删**（校验当前行 ID） | `delete-reuse skip-extra-search` |
| delete（超时） | 确认单超 5 分钟或行不在了 → 自动 reload + 重搜再删 | `receipt-stale` |
| delete（批量） | `--batch` / `QC_BATCH=1`：不需要人工确认，直接删；`batch-copy.sh --auto` 自动带上 | `receipt-skip batch` |
| all → materials | 发布后**只按新计划名搜一次**，搜到即用该行开抽屉加素材 | `new-plan-pick` / `row-ready skip-search` |

- 多候选（同名相邻计划）：**逐字比对计划名**（空白、全角/半角括号归一后相等），只认一字不差的那一条；一条都对不上就重搜（最多 3 次，第 2 轮前 reload），仍对不上则截图 `qc/newplan-miss-<ts>.png` 并报错停止，**绝不取第一条兜底**；真出现两条完全同名（平台不允许重名）则截图后停手。日志 `name-match` / `name-exact`。
- `materials` 第 2 个参数也接受**计划名称**（非纯数字即按名字开），`--row-ready` 表示「当前界面已经是目标行，别再搜」。
- 参数防呆：`delete`/`confirm` 的数字 ID 校验；`materials` 第 2 个参数误传 `*.json` 会直接报用法错误（此前曾把 params 路径当计划 ID 敲进搜索框）。
- 1.1.3+：新计划加素材的「已在目标行」判定**放宽**（表格只 1 行且含该计划 ID 即可，不看搜索框里是名称还是 ID）；`confirm` / `delete` 保持**严格判定**（搜索框必须等于计划 ID）防误删。
## 最高级铁律 3 条（违反 = 严重事故）

**铁律 1｜遇到问题：截图 + 分析 + 尝试处理，3 分钟封顶**
遇到问题或卡住时，第一动作是截图 + 分析 + 尝试处理——这是唯一允许的手段。
禁止：连续多轮试错、反复开弹窗、反复点同一批按钮。
3 分钟内解决不了，立即反馈异常（附截图、报错原文、卡在哪一步、已做的动作）。

**铁律 2｜严禁擅自绕过脚本/技能流程**
脚本定义的步骤是唯一合法路径。跑不通时不许自己发明替代做法，必须先报告（截图 + 报错 + 卡点），经用户批准后才能改流程。

**铁律 3｜改动要申请**
任何偏离脚本的改动（改参数、改步骤、改选择方式）都要先讲清楚，经用户同意后才动手。

---

## 计划复制常规原则

- **搜索计划 ID 次数不写死**，正常 2 次够；遇加载问题可刷新重搜，仍不行就反馈。
- **标准链路**：接到计划 ID → 进对应账户与端口 → 搜 ID → 单计划 → 详情页记录信息 → 关详情页 → 截图发用户确认 → 用户确认删除 → 删计划 → 新建计划 → 搜新计划名 → 单计划 → 详情加素材 → 点确定 → 完成。
- **新建完成后立即**：搜新名字 → 进详情 → 加素材，中间不插任何额外步骤。
- **「确定」= 任务终点**：素材弹窗点下「确定」后本次复制即完成。此后绝对禁止任何页面动作——不搜索、不开抽屉、不开 tab、不核对、不截图验证；直接汇报 计划 ID / 名称 / 参数 / 脚本回执。
- **同一组合唯一**：千川乘方按「商品 × 抖音号」唯一，平台没有复制按钮，同一组合也不能并存两条 → 复制必然是「删旧 + 建新」，删除不可恢复。
- **只动被点名的那一条计划**：不顺手改 ROI/预算、不删别的计划、不发布别的草稿；每次填完/提交前回读真实值，读不到按失败处理，不猜。

## 标准链路的脚本对照（执行参考，不改上面顺序）

| 链路 | 命令 | 通过标准 |
|---|---|---|
| 搜 ID → 单计划 | `node scripts/copy.mjs search <aavid> <计划ID>` | 列表唯一命中，名称/ID 对得上 |
| 抓参数 | `node scripts/capture.mjs <aavid> <计划ID> qc/params-<计划ID>.json [后缀]` | 抖音号数 / 商品ID / ROI / 预算 与原计划一致；`outJson` 必填，`[后缀]` 不传默认 `1124`（要建当天日期必须显式传，如 `1125`） |
| 截图发确认 | `node scripts/copy.mjs confirm <aavid> <计划ID>` | 用户收到「名称 + ID + 截图」并明确回复「删」 |
| 删计划 | `node scripts/copy.mjs delete <aavid> <计划ID> <确认单TOKEN>` | TOKEN 取 `confirm` 的输出；无单 / 超 30 分钟 / TOKEN 不符 / 截图丢失会被直接拒绝；通过后 toast「删除成功」+ 列表「共 0 条计划」 |
| 新建计划（含发布） | `node scripts/copy.mjs create <aavid> qc/params-<计划ID>.json` | 内部自动执行「发布计划」并回列表抓新计划 ID；回读 商品 / 抖音号数 / ROI / 预算 一致 |
| 搜新名 → 详情加素材 | `node scripts/copy.mjs materials <aavid> <新计划ID> qc/params-<原ID>.json`（默认白名单；`QC_WL_OFF=1` 全选） | 回执 `materials-applied ok` + `submitted:true`（脚本自动切到有勾选的号再点确定；**1.1.6 起勾选后按真实选中态核对，未勾满直接中止不提交，日志 `PICK-VERIFY-FAIL`**） |
| 点「确定」 | —— | 完成，汇报 ID / 名称 / 参数 / 回执，**不再动作** |

删除确认单 30 分钟失效；`delete` 没有有效确认单会直接拒绝。素材按一波流：一个弹窗、全号从上到下勾完、只点一次「确定」。

**净成交口径（1.0.40+）**：创编页营销目标卡片里 ROI 右侧是单选 `label.aurora-qc-radio-button-wrapper`（「1小时净成交金额」/「24小时净成交金额」，选中态 class 含 `-checked`）。`copy.mjs` 默认切到 **24小时净成交金额**；**原计划是 1 小时就带 `QC_METRIC=1h`**（按用户 2026-12-02 规则「口径参考原计划」，看列表行退款优化周期）。日志核对：`metric24 ok(clicked)` / `metric24 skip(1h)` / `metric24-bubble …`；失败重试 3 次仍不生效会直接中止（不发布）。切口径前脚本会先关 P3 火萤气泡（shadowRoot 里 `div.firefly-content__button`，`textContent`=「我知道了」、`innerText` 为空，只能按 textContent 匹配 + 真实鼠标点）——不关它会压住卡片把点击吃掉，表现是连点多次仍 `metric24 fail`。

## 附：已知脚本缺陷（技术备忘，非守则）

- plan-copy/scripts/pick-all.mjs：补点=取消勾选 已在 1.0.18 修复；漏勾第二屏 已在 1.0.19 修复。旧版对「视口外的卡」直接记 skipped 跳过（没有滚动这一步），14 个号只勾到 110/135。现在点完一屏后自动把素材弹窗的滚动容器推一屏再点，最多 10 轮；跑完 skipped 应为 0，不为 0 就必须带 chainInfo 如实汇报。
- copy.mjs all：创编后找新计划 ID 的 -32602 空转 已在 1.0.19 修复（Page.navigate 漏传 aavid）；现在发布后固定等 10s → 按计划名搜索 → 读行内 ID → 直接进详情加素材，不再 5 次 x 8s 重试。
- copy.mjs all 发布后的「按名搜」会因平台把长计划名断行而失败（如 `水乳2.0&Si y--1201`，报「搜到的不是刚建的计划」，EXIT=3）：日志 `new-plan <ID> <名称>` 里已经有新计划 ID，直接用该 ID 单独跑 `node scripts/copy.mjs materials <aavid> <新计划ID> qc/params-<原计划ID>.json` 补素材即可，不要重建计划。
- copy.mjs materials 之前在本机卡在 [75.7s] popup，1.0.19 实测 90s 跑完不卡；若再次卡住按守则重开标签页重试后仍失败即报。

---


平台硬规则：**一条计划由「商品 × 抖音号」唯一确定，同一组合在全店只能存在一条乘方计划**。所以没有「复制」按钮，同组合也不能并存两条。

复制 = ①记录原计划全部参数 → ②删除原计划（释放组合）→ ③用同商品、同抖音号、同预算/ROI 新建 → ④把素材重新挂上（逐号全选抖音主页素材）→ ⑤核对。

**风险全在"删错"和"建错"**：删除不可恢复，所以删除前必须搜索唯一性自查 + 用户明确确认。

---

## 1. 前置检查（每次开工先做，30 秒）

### 1.1 浏览器连得上吗（先探测，不要假设）

```bash
curl -s http://127.0.0.1:9222/json/version
```

- **复制技能连的是 9223**（独立浏览器实例，与巡航的 9222 物理隔离）：`curl -s http://127.0.0.1:9223/json/version`。没开就双击 `scripts/start-qc-copy.cmd`，首次需在该窗口单独登录一次千川（登录态存在 `%USERPROFILE%\qc-chrome-copy`）。两个实例可以同时开，各用各的标签页，不会互相抢。
- 返回 `Browser: Edg/...` 或 `Chrome/...` → 已可用，直接进入 1.2
- **连不上**时按下面顺序处理，不要默认"一定是 Edge 在某个固定路径"：

1. 先问用户一句：**"你平时用哪个浏览器登千川？我可以用 Edge 或 Chrome。"**
2. 常见安装位置（Windows）：
   - `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`
   - `C:/Program Files/Microsoft/Edge/Application/msedge.exe`
   - `C:/Program Files/Google/Chrome/Application/chrome.exe`
   - `C:/Program Files (x86)/Google/Chrome/Application/chrome.exe`
   - `%LOCALAPPDATA%/Google/Chrome/Application/chrome.exe`

   macOS：`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`、`/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`
3. 启动（`<BROWSER>` 换成上一步找到的路径，`<PROFILE_DIR>` **优先复用用户已经登录过千川的那个 profile 目录**）：

```bash
( nohup "<BROWSER>" \
  --remote-debugging-port=9222 --remote-allow-origins=* \
  --user-data-dir="<PROFILE_DIR>" \
  --no-first-run --no-default-browser-check --start-maximized \
  "https://qianchuan.jinritemai.com/login" >/tmp/browser.log 2>&1 & )
```

启动命令会挂住不返回，属正常；**绝对不要 job_kill 这个后台任务**——会杀掉整棵进程树的浏览器。

- 启动不了（报 `mojo ... 拒绝访问 (0x5)`、被沙箱拦、或用户机器上没有可用的浏览器）：**把命令原文发给用户，让他自己执行**，不要反复重试、不要自己造一个新 profile。
- ⚠️ 用别人的机器时，**不知道他哪个 profile 登录过千川**。宁可先问，也不要新建 profile 让他白扫码。

### 1.2 登录态与账户（没登录就停下来问人）

打开 `https://qianchuan.jinritemai.com` 后先读一屏文本，再决定动作：

| 页面状态 | 处理 |
|---|---|
| 二维码 / 手机号 / 验证码登录页 | **停**。告诉用户"请在浏览器里扫码或登录千川，好了告诉我"，然后等回复，不要尝试自己登录 |
| 停在「选择账户」列表 | 用 JS click 点目标账户名的叶子元素（搜索框 setter 无效）；只有一个账户就直接点它 |
| 已进入后台（URL 带 `aavid=`） | 继续 |

- **账户 ID 不要写死**：从 URL 的 `aavid=` 读出当前账户 ID 并记下，后续所有 URL 都用它。
- 用户没指定账户时问一句"要操作哪个千川账户？"；他给了名称就按名称点，没给就用列表里唯一那个并复述确认。
- 进入后核对页面上显示的账户名；对不上就退回重选。
### 1.3 量一次坐标（屏幕/缩放变了就必须重做）

```js
({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })
```

历史值：`1528 × 732, dpr 1.25`（截图 1910×915）；也曾出现过 `dpr 2`（截图 3824×1896）。
**换算：CDP 坐标 = 截图坐标 ÷ dpr。** 小图标别肉眼估，用 `getBoundingClientRect()` 取中心。

### 1.4 执行器

所有操作通过 `scripts/cdp.mjs` 执行，命令写在 JSON 里：

```json
{ "match": "qianchuan", "actions": [
  { "cmd": "nav", "url": "https://..." },
  { "cmd": "wait", "ms": 9000 },
  { "cmd": "eval", "expr": "(()=>{...})()" },
  { "cmd": "shot", "path": "<工作目录>/qc/x.png" }
] }
```

命令：`eval` / `shot` / `clickAt(x,y)` / `clickText(text,exact,index,scope)` / `findText` / `setInput(sel,text)` / `insertText(text)` / `key(key)` / `type` / `nav` / `reload` / `wait(ms)` / `scroll(y)` / `text` / `tabs` / `inputs`。

**铁律**：能 JS `.click()` 生效的就用 JS click（tab、checkbox、行内按钮）；只有**素材卡片**这类 React 合成事件不认的元素才用真实鼠标点击。

---

## 2. 六阶段流程

| 阶段 | 内容 | 耗时 | 要用户确认 |
|---|---|---|---|
| A | 进列表 → 搜索到唯一一条 | ~30s | 否 |
| B | 抓原计划全部参数 | ~2min | 否 |
| C | 删除原计划 | ~1min | **必须** |
| D | 按参数新建 | ~4min | 否 |
| E | 逐号全选素材 + 核对 | ~3min | 否 |

### A. 进列表并搜索到唯一一条

```bash
# A1 导航（uniVideoTab=1 商品自选 / =2 全店托管）
https://qianchuan.jinritemai.com/overall-prom?aavid=1860000000000001&campaignType=1&uniTab=ad&marGoal=1&uniVideoTab=1&overallPromViewTab=plan
```

```js
// A2 关掉挡住整页的弹窗（它开着会拦键盘，Enter 完全无效）
(()=>{const t=document.body.innerText;if(!/全店托管重磅升级/.test(t))return 'NOPOP';
 const d=[...document.querySelectorAll('div')].filter(e=>e.innerText.includes('全店托管重磅升级')
   &&e.getBoundingClientRect().width>300&&e.getBoundingClientRect().width<1200);
 if(!d.length)return 'NOBOX';const r=d[0].getBoundingClientRect();
 return {x:Math.round(r.right-30),y:Math.round(r.top+25)}})()   // 拿到的坐标用 clickAt 点
```

```js
// A3 必须点「商品自选」radio（URL 会被重写成全店托管）
(()=>{const r=[...document.querySelectorAll('.aurora-qc-radio-button-label')]
  .find(e=>e.innerText.trim()==='商品自选');if(!r)return 'NORADIO';r.click();return 'OK'})()
// 若返回 NORADIO，先点「计划视图」tab：
// [...document.querySelectorAll('.aurora-qc-tabs-tab')].find(e=>e.innerText.trim()==='计划视图').click()
```

```js
// A4 搜索（强制步骤）：用 placeholder 含「回车搜索」的那个框
(()=>{window.scrollTo(0,0);const i=document.querySelector('input[placeholder*="回车搜索"]');
 if(!i)return 'NOSEARCH';const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
 s.call(i,'');i.dispatchEvent(new Event('input',{bubbles:true}));i.focus();
 return document.activeElement===i?'READY':'NOFOCUS'})()
```
→ `{"cmd":"insertText","text":"<计划ID>"}` → `{"cmd":"key","key":"Enter"}` → 等 9 秒

```js
// A5 判定：必须 count === "1"
(()=>{const t=document.body.innerText.replace(/\s+/g,' ');
 return {count:(t.match(/共(\d+)条计划/)||[])[1],
   rows:[...document.querySelectorAll('tr')].filter(r=>/ID：/.test(r.innerText)).map(r=>r.innerText.replace(/\s+/g,' ').slice(0,90))}})()
```

**count 必须是 1。** 不是 1 就停下排查：常见是弹窗没关、框不在视口（`window.scrollTo(0,0)`）、或输入值被拼接成脏值（先 setter 清空再 insertText）。
按 ID 搜不到时，改用**计划名**搜（搜索框对个别 ID 不敏感）。

### B. 抓参数

```js
// B1 打开详情：先滚到行，再点计划名 span 中心（不要改 URL 加 adId，会整页卡死）
(()=>{const tr=[...document.querySelectorAll('tr')].find(r=>r.innerText.includes('<计划ID>'));
 tr.scrollIntoView({block:'center'});return 'OK'})()
(()=>{const sp=[...document.querySelectorAll('span')].find(e=>e.innerText.trim()==='<计划名>');
 if(!sp)return 'NOSPAN';sp.scrollIntoView({block:'center'});const r=sp.getBoundingClientRect();
 return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()
```

成功判据：URL 出现 `adId=<ID>`，页面出现 tab「数据」。
**抽屉卡「加载中」**：nav 回列表 → 重新搜索 → 再点计划名，一次就好，不要干等。

切 tab 一律 JS click（clickAt 会打穿把抽屉关掉）：

```js
(()=>{const t=[...document.querySelectorAll('[class*=tabs-tab]')]
 .filter(e=>{const r=e.getBoundingClientRect();return r.y>60&&r.y<140&&r.x>240&&e.innerText.trim()==='<tab名>'});
 if(!t.length)return 'NOTAB';t[t.length-1].click();return 'OK'})()
```

| tab | 读什么 | 等待 |
|---|---|---|
| 商品 | `matchAll(/ID[：:]\s*([A-Za-z0-9_]+)/g)` | 3s |
| 抖音号 | `innerText.indexOf('在投商品信息')` 起 2000 字；每页 10 条要翻页 | **9s** |
| 素材 | `match(/共\s*(\d+)\s*个视频/)` | 3s |
| **详情** | `innerText.indexOf('当前选择的抖音号')` 起 1400 字 = 参数全集 | 3s |

**关闭抽屉**：`{"cmd":"key","key":"Escape"}`（一次即可，比找 × 按钮可靠）。

### C. 删除（唯一必须用户确认的步骤）

1. 确认「共1条计划」后，把该行滚到可见，**截图**
2. 截图必须是**搜索后只剩单条计划的列表页**，能看清 计划名/ID/每日预算/ROI/投放状态 —— **不要发「确定要删除计划吗」弹窗截图**
3. 附参数表，等用户回「确认删除」
4. 在同一搜索结果页点行内「删除」（JS click 叶子节点）：

```js
(()=>{const tr=[...document.querySelectorAll('tr')].find(r=>r.innerText.includes('<计划ID>'));
 const b=[...tr.querySelectorAll('*')].filter(e=>e.innerText&&e.innerText.trim()==='删除'&&e.children.length===0);
 if(!b.length)return 'NOBTN';b[b.length-1].click();return 'OK'})()
```

5. 弹窗「确定要删除计划吗？删除后不可恢复」→ 点确定（**按钮文案可能在伪元素里，按文本筛不到时用坐标 clickAt**）：

```js
(()=>{const btns=[...document.querySelectorAll('button')].filter(b=>b.innerText.trim()==='确定'&&b.getBoundingClientRect().width>0);
 if(!btns.length)return 'NOBTN';btns[btns.length-1].click();return 'OK'})()
```

6. **等待 ≥60 秒**（按钮会转圈很久），以 toast「删除成功」+「共0条计划」为准。

### D. 新建

```
https://qianchuan.jinritemai.com/create-ad/overall-product?aavid=1860000000000001
```
等 14 秒；若弹「联盟合作达人自动投功能上线啦」先关掉。

```js
// D1 添加商品（按钮可能是 div.oc-button-wrap 里的 button）
(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='添加商品');
 if(!b)return 'NOBTN';b.click();return 'OK'})()
```

```js
// D2 搜商品：**先取消「只看可投商品」勾选**，否则常搜出 0 条
(()=>{const c=[...document.querySelectorAll('label')].find(e=>/只看可投商品/.test(e.innerText));
 const cb=c&&c.querySelector('input[type=checkbox]');if(cb&&cb.checked)cb.click();
 const i=document.querySelector('input[placeholder*="商品名称"]');if(!i)return 'NOINPUT';
 const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
 s.call(i,'');i.dispatchEvent(new Event('input',{bubbles:true}));i.focus();return 'READY'})()
```
→ insertText 商品ID → key Enter → 等 8 秒 → 应显示「共1条记录」

```js
// D3 勾选商品（取 innerText 最短、含商品ID、含 checkbox 的祖先）
(()=>{const id='<商品ID>';const c=[...document.querySelectorAll('*')]
  .filter(e=>e.innerText&&e.innerText.includes(id)&&e.querySelector('input[type=checkbox]'));
 c.sort((a,b)=>a.innerText.length-b.innerText.length);
 if(!c.length)return 'NOCB';c[0].querySelector('input[type=checkbox]').click();return 'OK'})()
```
→ 底部「已选 1/30」→ `clickText "下一步" exact`（中心约 (1460,700)）→「已添加：1/30」

```bash
# D4 添加抖音号：点 clickText "添加抖音号" exact，抽屉打开后分批勾选（每批 4–5 个）
node scripts/gen-batch11.mjs "ID1,ID2,ID3,ID4" batch.json && node scripts/cdp.mjs batch.json
```
**进度只看底部「当前商品已选：N/30」**；勾到与列表行显示的「N 抖音号」一致即停。
→ `clickText "确定" exact` 关抽屉 → 商品行显示「N个抖音号」

```js
// D5 表单一次填完（ROI 取第 1 个 aurora-qc-input-number-input）
(()=>{const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
 const set=(el,v)=>{if(!el)return false;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.blur();return true};
 const roi=document.querySelector('input.aurora-qc-input-number-input');
 const bud=document.querySelector('input[placeholder="请输入"]');
 const nm=document.querySelector('input[placeholder*="计划名称"]');
 return {a:set(roi,'<ROI>'),b:set(bud,'<预算>'),c:set(nm,'<计划名>'),
   roi:roi&&roi.value,bud:bud&&bud.value,name:nm&&nm.value,
   sw:[...document.querySelectorAll('[role=switch]')].map(e=>e.getAttribute('aria-checked'))}})()
```

**计划名规则：原计划名 + 日期后缀换成当天**（如 `…--1113` → `…--1118`），≤50 字符。

```js
// D6 发布：按钮在视口外时要先滚过去
(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.innerText.trim()==='发布计划');
 if(!b)return 'NOBTN';b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();
 return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()
```
→ clickAt → 弹窗「为保证乘方投放的唯一性…」→ `clickText "确认发布" exact` → 跳到 overall-prom（URL 含 `sourceFrom=createSuccess`）

```js
// D7 读新计划 ID：点商品自选 → 用计划名搜 →「共1条」→ 行内 ID：xxx
```

### E. 素材（全选 / 白名单两种模式）

> 模式：默认白名单（自动取 align/whitelist-*.json 最新一份，只勾白名单或近 7 天发布的卡）；`QC_WL_OFF=1` 回到全选。白名单模式新建计划名自动加 `bmd` 后缀（1.0.50+）。
> 铁律（2026-12-04 用户实测）：提交前必须停在有勾选的抖音号下，「确定」才可点；脚本已自动切到勾选最多的号并校验按钮可点、弹窗真关闭才算提交成功。

1. 点计划名开抽屉（URL 出现 adId）→ 素材 tab（JS click）→ `clickText "添加视频" exact`
2. 判定弹窗已开：页面文本匹配 `/已选择 \d+\/200/`
3. 读弹窗里的抖音号名单（**按弹窗实际顺序与文字**）：

```js
(()=>{const navs=[...document.querySelectorAll('.main-vmok-plugin-tabs__nav-list')]
  .map(l=>[...l.children].map(c=>c.innerText.trim()).filter(Boolean));
 return {modal:/已选择\s*\d+\/200/.test(document.body.innerText), navs}})()
```

4. 一次跑完（**必须逗号串；单号也要写成 `"名字,"`**；带 emoji/全角括号要加引号）：

```bash
node scripts/pick-all.mjs "抖音号名1,抖音号名2,...,抖音号名N"
```
输出 `{"ok":true,"submitted":true,"totalVideos":"共N个视频","log":[{name,cards,before,after,delta}]}`

5. 核对：`match(/共\s*(\d+)\s*个视频/)`，等于各号主页视频数之和即通过。

> 素材口径：默认**白名单模式**（只勾白名单 + 近 7 天发布，见下文「素材模式」）；`QC_WL_OFF=1` 时全选抖音主页视频、不剔除「已删除」。素材数比原计划多属正常 —— 原计划数字是「投放中」筛过的。

---

## 3. 铁律清单（改代码前先读）

> 本节是**实现层代码戒律**（怎么点、怎么等、哪些类名会变）；与开头的「最高级铁律 3 条」冲突时，以那 3 条为准。

**确认与安全**
1. 必须先在列表搜索、确认**只剩 1 条**才允许删除；禁止在多条可见时点删除。
2. 确认截图 = 单条计划列表页（不是删除弹窗），要能看清计划名/ID/预算/ROI/状态。
3. 用户确认后就在**同一搜索结果页**点删除，不再重新搜索。
4. 某抖音号加不进去（提示「商品与该抖音号已存在商品投放计划」）→ 记下号与提示上报，**不要反复硬试**。

**业务规则**

5. 计划名 = 原名 + 日期后缀改成当天。
6. 原计划中**已删除的抖音号不选**；最终计数与列表行显示的「N 抖音号」一致即可。
7. 「无抖音号（仅含商城流量）」是计划自带行，创编不选。
8. 含达人佣金出价由系统自动勾，核对 true 即可；智能优惠券默认启用、AIGC 默认关、投放日期默认长期，都不用动。
9. 用户若要改 ROI/预算，按他给的值填，其余照抄原计划。

**点击与技术**

10. 坐标 = 截图坐标 ÷ dpr；小图标用 `getBoundingClientRect()` 取中心。
11. tab、checkbox、行内按钮 → JS `.click()`；素材卡片 → 真实鼠标点击。
12. 输入框只用 `eval focus` + `insertText`，**不要 clickAt 输入框**（会打回 body，之后 Enter 全失效）。
13. 抖音号横向列表 `scrollIntoView` 无效 → 按名称 JS click 切号。
14. 抽屉打开时右侧全被覆盖，别在 x>300 区域点列表。
15. 手工改 URL 加 `&adId=` 会卡整页 → 只通过点计划名进详情。

**时序**

16. 新建页白屏 → 等 14s；列表刚 nav 完「共0条计划」→ 等 9s 再点商品自选。
17. 抖音号抽屉搜索结果 5–10s 才刷新，刷新前显示的是上一次结果 → 轮询 8×2.5s。
18. 切抖音号后等 ≥2.5s 再读卡片。
19. 删除后按钮转圈久，**等 ≥60 秒**再看结果。

**环境**

20. 沙箱内启动 Edge 报 mojo 拒绝访问 → 必须提权启动；启动 Edge 的后台任务永不 job_kill。
21. 本机没有 `python` 命令（exit 9009）→ 处理 JSON 用 `node -e`。

---

## 4. 故障速查

| 现象 | 原因 | 处理 |
|---|---|---|
| 列表「共0条计划」且无行 | 落在全店托管 / 未加载完 | 点「商品自选」radio，等 4s |
| 搜索回车无效、仍是全量 | 升级弹窗拦键盘 / 框不在视口 | 先关弹窗 + `window.scrollTo(0,0)` 再搜 |
| 搜索值变成脏串 | setter 设值后又 insertText 追加 | 先 setter 清空，再 insertText |
| 点计划名无反应 | 行不在视口 | 先 `scrollIntoView({block:'center'})` 再取坐标 |
| 抽屉空白/加载中 | 渲染失败 | nav 回列表重新搜索再点 |
| 发布按钮点了没反应 | 被抽屉挡住 / 在视口外 | 先关抽屉，再 scrollIntoView 后 clickAt |
| 抖音号勾不上、计数不增 | 已被别的计划占用 / 是已删除的号 | 记录上报，别硬试 |
| 素材卡片点了没选中 | 用了 JS click | 改真实鼠标点击（pick-all 已处理） |
| 全选后视频数偏少 | 某号切 tab 失败 | 看 log 里哪个号 cards=0，重跑该号 |
| 商品抽屉一直「共0条记录」 | 接口卡住 / 「只看可投商品」勾着 | 先取消该勾选；仍空就请用户手动刷新浏览器 |

**卡住超过 3 分钟没有进展 → 立刻截图 + 问用户，不要自己反复试。**

---

## 5. 交付物（每条计划完成）

1. 参数归档：`docs/NN-计划参数-<原计划ID>.md`
2. 复制记录：`docs/NN-复制记录-<原计划ID>.md`（新计划 ID、抖音号表、素材数、截图路径、差异说明）
3. 回复用户：原计划已删除 + 新计划 ID/名/状态/ROI/预算/抖音号数/素材数 + 差异说明
4. 截图：删除前单条计划截图、新计划素材页截图

---

## 6. 脚本

| 脚本 | 用途 |
|---|---|
| `scripts/cdp.mjs` | 通用 CDP 执行器（所有操作都用它） |
| `scripts/gen-batch11.mjs` | 抖音号抽屉批量按 ID 搜索 + 勾选（最稳版本） |
| `scripts/pick-all.mjs` | 添加视频弹窗按抖音号名称逐号全选并提交；带 --whitelist 时只勾白名单/近 7 天 |
| `scripts/whitelist.mjs` | 从素材数据库 xlsx 抽白名单（1小时净成交 ROI > 阈值）→ align/whitelist-<日期>.json |
| `scripts/capture.mjs` | 按计划 ID 抓参数（详情页抖音号/素材/ROI/预算/商品）→ 生成 `qc/params-<原ID>.json`，供 copy.mjs 直接使用 |
| `scripts/copy.mjs` | 一条龙：`confirm`（删除前确认单+截图推送）→ `delete <TOKEN>` → `all`（新建+发布+找新ID+加素材）；另有 `create/publish/materials/search/click` 子命令 |
| `scripts/notify-media.mjs` | 确认图推送 QQ 官方机器人 + 企业微信（copy.mjs confirm 自动调用） |
| `scripts/readmat.mjs` | 读「添加视频」弹窗当前勾选状态（每号卡片数/已选数），供素材阶段核对 |
| `scripts/start-qc.cmd` | 双击启动调试浏览器（9222 + `%USERPROFILE%\qc-chrome`，巡航实例） |
| `scripts/start-qc-copy.cmd` | 双击启动**复制专用**调试浏览器（9223 + `%USERPROFILE%\qc-chrome-copy`，与巡航实例物理隔离；首次需单独登录千川） |
| `scripts/newmat.mjs` | 投放中计划「达人新发布素材」自动加投：近 N 天未勾选的素材逐号补进计划（`scan` 只读 / `apply` 提交，1.0.35+） |
| `scripts/batch-copy.mjs` | 一条一条依次复制：队列文件逐条 capture → confirm → delete → all（素材按默认白名单模式）；常规模式每条等用户确认，`--auto` 批量模式免确认并逐条推 QQ/企业微信 |
| `scripts/matlib-xlsx.mjs` | 把 `align/matlib/plan-*.json` 导成「素材库表单」xlsx（素材明细 / 计划汇总 / 说明），补素材后跑一次即同步（1.1.0+） |
| `scripts/snapshot.mjs` | 只读快照：遍历账户「投放中」计划，逐页读素材卡片 → `align/snapshots/snap-<时间>.jsonl`（不勾选、不提交） |
| `scripts/snap2records.mjs` | 快照 JSONL → `align/snap-records/records-*.csv`，供 `db.mjs` 并入在投素材库 |
| `scripts/db.mjs` | 建/更新素材库：`build`（读 records-*.csv → `align/db.json`）/ `stats` |
| `scripts/align.mjs` | 对「素材上传对齐表」逐行判定已添加/未添加，出三 sheet 报表 |
| `scripts/align-links.mjs` | 同上，但**按视频ID精确比对**（解析 v.douyin.com 短链取真实视频ID），对齐表带短链时首选（1.1.20+） |
| `scripts/xlsx.mjs` | 零依赖 xlsx 读写（readXlsx / writeXlsx），白名单表单与素材库表单共用 |

> **落盘位置**：确认单与删除前截图写在 `$QC_WORKDIR/qc/`（`QC_WORKDIR` 不设时用当前工作目录）。`confirm` 与 `delete` 必须在同一目录/同一 `QC_WORKDIR` 下执行，否则 delete 会以「没有确认单」拒绝；跨会话协作时两边各自指向自己的工作区即可，互不弹授权。

用法示例：

```bash
# 生成动作文件再执行
node scripts/gen-batch11.mjs "64390534277,51291549551,3387040" b1.json
node scripts/cdp.mjs b1.json

# 素材全选（逗号名单，单号也要带尾逗号）
node scripts/pick-all.mjs "盖盖,蓝莓多米,在下猫猫雨哎"

# 抓参数 → 出确认单 → 删除 → 重建（新名后缀 1124）
node scripts/capture.mjs 1860422794525708 1880459534529783 qc/params-1880459534529783.json 1124
node scripts/copy.mjs confirm 1860422794525708 1880459534529783      # 打印 TOKEN + 截图
node scripts/copy.mjs delete  1860422794525708 1880459534529783 <TOKEN>
node scripts/copy.mjs all     1860422794525708 qc/params-1880459534529783.json
```

自动化要点（1.0.10 起已在代码里）：
- 发布后 CDP 会报 `Inspected target navigated or closed`，这是页面跳转，发布通常已成功；`all` 会重导航列表并**按首行计划名核验**新计划 ID，不再依赖旧标签页 DOM。
- 「添加视频」弹层从右侧滑入会短暂停在视口外（x≈innerWidth）：先**轮询等落位 ≤18s**，真异常才关标签重开（`reopen-tab`）重试。
- 详情页「抖音号」tab 解析只取在投行：过滤「已删除」「无抖音号（仅含商城流量）」与计划行；aweme ID 含 `_`、`.`（如 `Xxxxxx_789.`、`_0528ff`、`Yang33ei.`），字符集不能只写 `[A-Za-z0-9]`。

> 换账户时：把全文的 `aavid=1860000000000001` 换掉，profile 目录换成对应账户专用目录（不同账户建议分开 profile）。

## 7. 一句话流程

> 进列表 → 点商品自选 → 搜 ID 得「共1条」→ 点计划名抓参数 → 存档 → **单条截图 + 等确认** → 删 → nav 新建页 → 商品 → 抖音号 → ROI/预算/计划名 → 发布 → 点计划名 → 素材全选 → 核对数字 → 归档汇报。

更多细节见 `references/01-完整操作手册.md`（536 行完整版）、`references/02-新建界面结构.md`、`references/03-弹窗处理.md`、`references/04-浏览器会话.md`、`references/05-弹窗清单.md`（气泡/确认框登记表）、`references/06-匹配规则与字段口径.md`、`references/07-在投素材库与快照.md`。
## 只勾原计划素材（--only，1.0.32+）

- 抓清单：capture.mjs 会写 params.materialsList（每条含 素材ID / 文案 / 抖音号名 / 抖音号ID）；已删除的计划加 --deleted 先筛「已删除」再搜 ID。
- 加素材：copy.mjs materials <aavid> <新计划ID> <params.json> only；或整条复制 copy.mjs all <aavid> <params.json> --only。
- 匹配规则：先按抖音号收窄，再按文案命中；同账号同文案的重复素材会全部勾选（可能比原计划多 1~2 条）；缺料只记 ONLY-MISSING 日志，随后照常提交。

## 新发布素材自动加投（newmat.mjs，1.0.35+）

- 场景：计划投放中，达人后续发布了新视频，计划不会自动抓取 → 按「近 N 天且未勾选」补进计划。
- 判据只看弹窗卡片的 `createtime`（视频发布时间），**不要**用「排在最前面就是新素材」这种经验判断（会把超期未勾的误勾）；同一账号同文案的重复视频全部勾选。
- `node scripts/newmat.mjs scan <aavid> [--days=30] [--plan=ID]` 只读，打印每个号的候选数；`apply` 才真勾选并提交。**素材勾选规则三条链路统一**（用户 2026-12-15 定）：唯一出口 `selrule.mjs` —— 窗口 `RECENT_DAYS=30`（只允许 `--days=N` 临时覆盖）、兜底 `FALLBACK_TOP=3`、黑白判据 `classify()`；公式＝未勾选 且 非黑 且（标题命中白名单 或 发布时间在近 30 天）。白名单只存质量（优质/劣质），不含时间字段。
- 只筛一次「投放中」，之后只做「搜 ID → 加素材 → 搜下一个 ID」；搜不到刷新一次，再搜不到就报异常，不反复试。
- 提交时必须停在**有勾选的账号 tab** 上点「确定」（停在没勾选的号，确定按钮点不动）；点完「确定」即完成，不再核对、不截图。
- 记录：`$QC_WORKDIR/newmat/records-<aavid>.csv` + `run-*.log` + `state-<aavid>.json`（断点续跑，`--force` 重来）。

## 一条一条依次复制（batch-copy.mjs，1.1.66 起；.sh 版同参数，留给有 bash 的机器）

- 触发：用户给多个计划 ID 要求「依次复制」。**常规模式**每条出确认图后停下等用户回「确认删除」；用户说「批量复制」时用 `--auto`（免人工确认，但删除仍走 confirm 确认单 + delete 唯一行校验，每条成功推 QQ + 企业微信）。
- 队列文件每行：`计划ID [后缀] [ROI]`，`#` 开头为注释；后缀缺省=当天 MMDD。
- 三步命令：
  - 常规：`node scripts/batch-copy.mjs <aavid> <queue.txt>` → 出第 1 条确认图后退出码 10，并打印续跑命令；
  - 续跑：`node scripts/batch-copy.mjs <aavid> <queue.txt> --approved=<TOKEN>` → 删 → 建 → 加素材，然后自动进入下一条并再次停下等确认；
  - 批量：`node scripts/batch-copy.mjs <aavid> <queue.txt> --auto`
- 口径跟原计划：`capture.mjs` 写 `params.metric`（读列表行「退款优化周期」），batch 据此设 `QC_METRIC=1h`，否则默认 24小时。
- 状态目录 `$QC_WORKDIR/qc/batch/<队列名>/`：`<计划ID>.log` / `.token` / `.done`、`results.tsv`、`failed.txt`；已 done 的跳过，失败停在当条（`BATCH-FAIL`）不跳过。
- `all` 若因「按名搜断行」中断但日志已有 `new-plan`，batch 自动补跑 `materials`，以 `materials-applied ok` 为准。
- `--dry` 只跑 capture，验证队列与状态目录。

## 素材模式：全选 / 白名单（1.0.48+）

- 默认白名单（1.0.50+）：`node scripts/copy.mjs all <aavid> <params.json>` 不传 `--whitelist` 也自动取 `$QC_WORKDIR/align/whitelist-<日期>.json` 最新一份；只想全选时加 `QC_WL_OFF=1`（或 `--no-whitelist`），即每个号主页视频全勾。
- 白名单：先建库再复制——

```bash
node scripts/whitelist.mjs build <素材数据库.xlsx> --roi=1.5 --days=7   # 产出 align/whitelist-<日期>.json
node scripts/copy.mjs materials <aavid> <新计划ID> <params.json> --whitelist=align/whitelist-<日期>.json
node scripts/copy.mjs all <aavid> <params.json> --whitelist=align/whitelist-<日期>.json
```

- 勾选规则：卡片标题归一化后完全命中白名单标题，或卡片 createtime 在近 N 天（默认 7）内；两者任一即勾。
- 同名标题（同一条创意多次上传）：只勾「创建时间与白名单最接近」的那一张（1.0.49+），其余打 `SKIP-DUP` 跳过。
- 默认模式（1.0.50+）：不传 `--whitelist` 也走白名单，自动取 `$QC_WORKDIR/align/whitelist-<日期>.json` 最新一份；`QC_WL_OFF=1` 或 `--no-whitelist` 回到全选。
- 命名（1.0.50+）：白名单模式新建的计划名统一加 `bmd` 后缀（如 `唇精华&橙子--1204bmd`），便于和全选模式建的区分。
- 素材库同步（1.1.1+）：复制或单独 `materials` 提交成功后，自动把本轮各抖音号读到的全部卡片写 `$QC_WORKDIR/align/matlib/plan-<新计划ID>.json`（与 `newmat.mjs` 同格式，回执 `LIB-SYNC`）；`QC_MATLIB_OFF=1` 关闭。
- 干跑：`QC_WL_DRYRUN=1` 只勾不点确定（验证名单，不提交）。
- 回执：`WHITELIST`（titles / hit / miss / clicked / dry）+ `SUBMIT-TAB`（tab / sel / btn）。
- 口径提醒：卡片上的 `itemid` 是抖音视频ID，与千川素材ID不是同一体系，别拿素材库的素材ID去对卡片；标题才是桥。

## 每步清气泡（1.0.48+）

- `sweepBubbles(page, where)` 在每个入口扫一遍火萤气泡（P1 / P1 变体 B / P3），命中就真实鼠标点掉；单次扫描约 15ms。
- 覆盖点：nav / page-ready / tabs / search-n / search-name / mat-drawer / popup / publish；列表就绪由 openList 的 sweep 覆盖。
- 结束打印 bubbles 统计；found>0 说明这次真的关掉过气泡。


## 素材库表单自动同步（1.1.0+）

- 写入时机：`newmat.mjs scan|apply` 每条计划读完所有抖音号卡片后（提交前）就写，**本次没有候选也会写** → 扫一遍即刷新库。
- 文件：`$QC_WORKDIR/align/matlib/plan-<计划ID>.json`，结构 `{planId, planName, aavid, syncedAt, source, awemes:[{name, cards:[{vid,uid,title,ct,sel}]}], diff:{prev,added,removed,cards,sel}}`。`vid` 是抖音视频ID（卡片 `itemid`），不是千川素材ID；`sel=1` 表示该素材已勾选在计划里。
- 回执：`LIB-SYNC plan=… awemes=… cards=… sel=… prev=… added=… removed=…`。`added` 包含用户手工新加的素材，`removed` 是已从计划里去掉的。
- 导表：

```bash
node scripts/matlib-xlsx.mjs                 # align/matlib → align/素材库表单-<日期>.xlsx
node scripts/matlib-xlsx.mjs --out=xxx.xlsx  # 指定输出
```

三张 sheet：素材明细（计划ID / 计划名称 / 抖音号 / 视频ID / 抖音号UID / 素材标题 / 发布时间 / 是否已勾选 / 同步时间）、计划汇总（计划ID / 计划名称 / 抖音号数 / 素材数 / 已勾选数 / 新增 / 移除 / 上次同步）、说明。
- 素材库由**每一次素材变动动作**（复制 / 补素材 / 定点补 / 以后新增的素材动作）实时更新，日常核对与定点补一律直接读它。**没有用户命令严禁跑 `snapshot.mjs`**（用户 2026-12-11：「没有我命令严禁私自跑」）：它每处理一条计划就整页导航一次，45 条计划约 50 分钟，用户会看到页面反复刷新；只有用户点名「重扫在投素材」才跑（再 `snap2records.mjs` + `db.mjs build` 并入核对库）。

---

## 定点补素材（对齐表 → 只补那几条 → 回传表）

用户丢一张「素材上传对齐表」（带货产品 / 负责人 / 达人昵称 / 抖音分享短链），回他一张带「处理情况」的回传表。四步，只有 `apply` 动页面：

```bash
# 判据（不动页面）
node scripts/align-add.mjs report "<对齐表.xlsx>" [--no-fetch]
node scripts/align-add.mjs plan "<对齐表.xlsx>"

# 执行（动页面）——推荐：执行器一条命令跑完整批（1.1.69 执行单位＝计划：加号+补素材一次进出，不等同步）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/align-add-apply.ps1 "<对齐表.xlsx>" [-Only=2,3] [-Limit=N] [-Dry]
bash scripts/align-add-apply.sh "<对齐表.xlsx>" [--only=2,3] [--limit=N]    # 有 bash 的机器

# 回传表（原表不动，状态写进「处理情况」列）
node scripts/align-add.mjs back "align/定点补素材-判定-<日期>.json"
```

- **回传表只加列，不动原表**：以用户给的对齐表为底，列名/列顺序/行顺序一律不改，只在末尾追加「目标计划ID / 目标计划名 / 抖音号 / 视频ID / 说明-证据 / 处理时间」；原表有「处理情况」列就把状态写进那一列。
- **定位按「商品 × 抖音号」**，不按「商品 × 负责人最新」（后者 12-10 实测取错 7 条计划，全 `ACCT-MISS`）。
- 判据与 `copy.mjs` / `newmat.mjs` 同一套（`selrule.mjs`）：黑名单永不勾，其余按用户给的表补。
- **执行统一用执行器 `align-add-apply.ps1`（Windows）/`align-add-apply.sh`（bash），不要逐条手敲**：执行器按**计划**处理（1.1.69）——一个计划里需加的号一次 `edit-plan run --names="A,B"` 加完，**不等同步**立刻 `newmat apply --plan --acct="A,B,C" --force` 一次补完该计划所有号，再逐号 `record`，全部 `done` 才算该计划成功；失败/未就绪记录后继续。全批跑完统一重试未 done 的计划（含 `nomat`）：pass2 原样 → pass3 重开标签 → 仍失败 `APPLY-FAIL`。`align-add.mjs apply` 内部 `spawnSync` 在 DSH 沙箱会 `EPERM`（`rc=null`、0 秒、无日志），所以必须由外部执行器逐条起 node。排查时可用 `queue --cmds` 只看命令。
- 一组一条、串行、真实鼠标点击；跑完回读素材库该 vid `sel===1` 才算已添加；状态写 `align/align-add-state.json`，可断点续跑。判定优先级：`ACCT-MISS` → 需加号；`cards=0` → 素材未就绪；有卡但目标 vid 不在该号卡列表 → 素材未就绪（不是「点不动」）；`clicked>0` 再以素材库复核覆盖。
- 浏览器必须停在「计划视图 → 商品自选」；卡住先 `node qc/dev/reopen-tab.cjs` 关标签重开，不要改脚本。

完整口径（定位四级、状态表、日志→状态映射、已知坑）见 `references/08-定点补素材.md`。
## 素材核对（原 `qianchuan-material-align` 技能，1.1.0 起并入）

### 一句话用途

用户给一张「素材上传对齐表」（列：日期 / 视频链接 / 达人昵称 / 带货产品 / 品牌 / 处理情况），要求核对**每一条素材到底有没有加投进计划**——本技能逐行输出「已添加 / 未添加」，已添加的给出命中计划 ID、计划名称、添加时间。

触发说法：「素材上传对齐检查」「核对这批素材有没有加到计划」「对齐表查一下」「这条视频加了没」「素材有没有漏加」。

### 三个关键（整套逻辑就这三条，别偏离）

1. **素材库（`align/matlib/plan-<计划ID>.json`）= 数据库。** 它是「每条在投计划当前有哪些素材卡片」的全量集合，同时也仍然有历史流水 `$QC_WORKDIR/newmat/records-<aavid>.csv`（计划ID、计划名称、抖音昵称、素材标题、发布时间、添加时间）用来给「添加时间」。
   **素材库必须随任何素材变动动作实时更新（用户 2026-12-09 / 2026-12-11 定）：** ① 复制计划成功那一刻，写入新计划的全量卡片；② 每次跑补素材（`newmat.mjs`），每读完一个抖音号卡片就覆盖写该计划全量；③ 定点补素材（`align-add.mjs` apply）后回读刷新；④ 以后新增的任何素材动作同样要写。**没有用户命令严禁跑 `snapshot.mjs`。**
   **日常核对不跑快照**——对齐直接用当时最新的素材库 + 历史流水；**没有用户命令严禁跑 `snapshot.mjs`**。
2. **判据 = 「抖音昵称 + 视频文案片段」是否命中数据库。** 抖音分享口令里 `【xxx的作品】…文案…https://v.douyin.com/…` 这一段就是文案片段；用「同一昵称 + 文案前缀一致」判定同一条视频。
   **不要用抖音作品ID（aweme_id）去对千川素材ID**——两者不是同一体系，用户已明确否决（2026-12-02）。

3. **两层证据 = 素材库（当前在投）＋ 历史流水（加过的时间）。** 命中素材库 = 这条视频确实躺在某条在投计划里（不管谁加的）；只在历史流水命中 = 我们加过但现不在投；两层都没有才是「未添加」。素材库由每一次素材变动动作实时更新维持新鲜，**没有用户命令严禁跑 `snapshot.mjs`**（用户 2026-12-09 与 2026-12-11 两次明确）；快照只作为「第二层备份」存在，用户点名才跑。实测同一张 70 行表：只查历史流水 29 已添加，加上素材库后 44 已添加。

### 前置条件

| 项 | 说明 |
|---|---|
| Node | 18+，零依赖 |
| 工作目录 | `QC_WORKDIR`（默认当前目录），记录库默认读 `$QC_WORKDIR/newmat`，数据库与结果默认写 `$QC_WORKDIR/align` |
| 历史记录 | 至少有一个 `records-*.csv`；没有就先跑加投再把记录放进来 |
| 对齐表 | `.xlsx`，第一张有数据的表；表头需含「日期 / 视频链接 / 达人昵称 / 带货产品」等列名（按名找列，找不到按固定位置兜底） |

### 第一步：建/更新数据库

```bash
node scripts/db.mjs build                     # 读 $QC_WORKDIR/newmat/records-*.csv
node scripts/db.mjs build --records=D:/a,D:/b  # 追加别的记录目录（逗号分隔）
node scripts/db.mjs stats                      # 看规模：条数/计划数/号数/时间范围
```

输出 `$QC_WORKDIR/align/db.json`，结构 `{ builtAt, sources, raw, dup, count, rows:[{addTime,planId,planName,aweme,title,publishTime,mode,src}] }`。
去重口径：`计划ID + 昵称 + 文案 + 发布时间` 全同视为同一条（同一视频加进多个计划算多条，这是对的）。
**已知脏数据**：崩溃批次可能写出「点了但没提交」的行；用 `--exclude=<添加时间前缀>` 剔除，例如 `--exclude=2026-12-02T04:38`。

### 第二步：查验

```bash
node scripts/align.mjs check <对齐表.xlsx> \
  [--out=结果.xlsx] [--json=结果.json] [--records=DIR] [--db=db.json] \
  [--exclude=2026-12-02T04:38] [--sim=0.72]
node scripts/align.mjs report <对齐表.xlsx> --json=结果.json   # 只出数据，不写 xlsx

对齐表的「视频链接」是抖音分享短链时，优先用视频ID精确核对（1.1.20+）：

```bash
node scripts/align-links.mjs check <对齐表.xlsx> [--out=结果.xlsx] [--json=结果.json] [--no-fetch]
```

判定四态：`已添加`（卡片存在且 sel=1）/ `库里有但未勾选`（卡片在计划里但没勾）/ `未添加`（素材库里没有这个视频ID）/ `短链解析失败`。短链解析走手机 UA 抓 302，结果缓存到 `$QC_WORKDIR/qc/links-cache.json`。
回执样例：`ALIGN-LINKS rows=33 added=25 unsel=1 miss=7 failed=0 plans=55 vids=3760 cards=4709`。
```

默认输出 `$QC_WORKDIR/align/对齐核对结果-<日期>.xlsx`。回执行样例：

```
ALIGN rows=80 added=51 missing=29 db=262 ms=47
ALIGN-REASONS 文案前缀精确:51
ALIGN-PRODUCT 绷带水2.0:29/8 控油洁面:9/9 绷带油:13/10 绷带水乳2.0:0/2
```

### 第一步半：快照（默认不跑，只有用户点名才跑）

**核对一张对齐表不需要快照。** 素材库已在三个时刻自动更新（复制成功 / 补素材 / 用户指定）；只有用户明确说「跑一下快照」「重扫在投素材」时才执行下面这一段，绝不为了出一张对齐表去等 30+ 分钟。

```bash
node scripts/snapshot.mjs <aavid> [--plan=计划ID] [--queue=计划ID清单.txt] [--skip=已扫.txt] [--max=N]
node scripts/snap2records.mjs
node scripts/db.mjs build --records=$QC_WORKDIR/newmat,$QC_WORKDIR/align/snap-records
```

- 用途：扫出「有人手工在页面里加/删、素材库还没同步」的差异，或素材库很久没更新时兜底重建。
- 连 `QC_CDP_PORT`（默认 9223）的千川标签页，只处理「投放中」计划：搜 ID → 开详情 → 素材 tab → 逐页读卡片（素材ID / 昵称 / 抖音号 / 发布时间 / 文案）→ Escape 关抽屉。**只读，不勾选、不点确定。**
- 速度：单计划 25–110 秒（115 个素材 107 秒）；45 条在投计划全量约 35 分钟。分次跑用 `--skip=已扫ID.txt` 断点续跑。
- 计划清单：表格翻页控件（`li.aurora-qc-pagination-next`）鼠标点与 JS 点都不翻页，`enumerate` 只能拿首页 10 条 → 用 `--queue`，ID 从 newmat 日志提：`grep -E '^\[[^]]+\] PLAN [0-9]+'`。
- 产物：`align/snapshots/snap-<时间>.jsonl`（每计划一行，含 materials 全量）+ `.log` + `plans-<时间>.json`。

### 结论口径（看到结果先对这一段，别自己加戏）

| 结论 | 依据（`匹配依据` 列） | 含义 |
|---|---|---|
| 已添加 | 文案前缀精确 | 同昵称下存在一条记录，文案以该片段开头 → 最可信 |
| 已添加 | 文案片段包含 | 片段出现在标题中间（口令把开头截掉了） |
| 已添加 | 前12字兜底 | 只靠前 12 字命中，**建议抽查** |
| 已添加 | 相似度 ≥0.72 | 平台改过文案/表情差异，**建议抽查** |
| 已添加 | 昵称不一致-文案命中 | 文案唯一命中但昵称对不上（改过名/表里填的是抖音号）→ 核对昵称 |
| 未添加 | （空） | 素材库和历史流水都没有 → 这条视频确实不在任何在投计划里 |

**必须向用户交代的局限**：判据是「这条视频在不在数据库里」，数据库两层——① 素材库（各在投计划当前的全部卡片，谁加的都算）；② 历史加投流水（newmat）。会误判的情形：素材库上次更新之后有人手工在页面里加/删过素材（这时只有用户点名跑快照才能补上）。汇报时给出素材库的覆盖计划数、卡片数与 `syncedAt` 最新时间。

### 输出文件（三个 sheet）

1. **核对结果**：行号 / 日期 / 达人昵称 / 带货产品 / 品牌 / 视频文案片段 / 核对结论（绿=已添加、红=未添加）/ 匹配依据 / 相似度 / 命中计划ID / 命中计划名称 / 添加时间 / 库内命中标题 / 备注。冻结首行 + 自动筛选。
2. **未添加清单**：只列未命中的行，附「同号有 N 条记录但都不是这条 / 库里没有该号的任何加投记录」备注。
3. **统计**：按带货产品、日期、品牌分组的 已添加/未添加/合计。

### 常见坑（都实测过）

- **日期是 Excel 序列号**：单元格可能是数字（如 `46356`），`align.mjs` 自动转 `yyyy-mm-dd`，别手工改表。
- **同一行重复**：客户表里可能出现同昵称同文案重复两行（实测 R50/R51），两行结论一致，报告里提一句即可。
- **昵称带 @ 或结尾 ~**：归一化会去掉开头 `@`、结尾 `~`，不影响命中。
- **昵称填的是抖音号**（纯数字）：库里存的是昵称，会走「昵称不一致-文案命中」分支，结论仍可用但要标注。
- **完整文案 vs 截断片段**：口令里的片段常被截断成「…」，我们只用前缀，天然匹配；若平台把文案改过（改标点/加话题）走相似度分支。
- **别把「未添加」直接判成漏加**：先看备注列里同号记录数，再交给用户判断。
- **素材弹窗翻页别写成单次 eval**：100+ 素材的计划在页面里一次跑完翻页会超过 240s，被 CDP 判超时（看起来像页面卡死）。`snapshot.mjs` 已改成按页分次 eval。
- **搜索回车必须用 JS `KeyboardEvent`（keyCode 13）**：`Input.dispatchKeyEvent` 不触发 React 搜索，列表不筛。
- **`--db` 要显式传**：`align.mjs check` 不传 `--db` 会自己重建一份只用 `newmat` 的库，把在投库甩掉（结果会退回 29/41）。

#### 与计划复制的衔接（同一技能内）

- 上游就是同一个技能里的 `scripts/newmat.mjs`（新发布素材自动加投）：它产生 `records-*.csv`（历史流水）与 `align/matlib/plan-*.json`（当前在投集合），两者一起构成核对用的素材库。**不要重复实现加投逻辑。**
- 本技能只读文件、只产报表，不改任何千川数据。

