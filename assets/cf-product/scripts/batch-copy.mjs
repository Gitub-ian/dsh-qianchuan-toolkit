#!/usr/bin/env node
// batch-copy.mjs —— 1.1.66：batch-copy.sh 的 node 版（本机 Windows + DSH 0.3.x 没有 bash，.sh 跑不了）
// 一条一条依次复制计划（顺序执行；失败即停，绝不跳过；不猜、不换计划）。行为与 batch-copy.sh 一致。
//
// 用法：
//   node batch-copy.mjs <aavid> <queue.txt>                  # 常规模式：每条出确认图后停下，等用户回「确认删除」
//   node batch-copy.mjs <aavid> <queue.txt> --approved=TOKEN # 常规模式续跑：带 confirm 的 TOKEN 继续当前这条（删→建→加素材）
//   node batch-copy.mjs <aavid> <queue.txt> --auto           # 批量模式（用户说「批量复制」时）：不等确认，逐条删+建，每条成功推 QQ/企业微信
//   node batch-copy.mjs <aavid> <queue.txt> --dry            # 只抓参数（capture）验证队列/状态，不删不建
//
// 队列文件：每行 计划ID [后缀] [ROI] [口径]；# 开头为注释；后缀缺省=当天 MMDD；口径写 1h 则强制 1 小时净成交
// 状态目录：<QC_WORKDIR>/qc/batch/<队列名>/：<计划ID>.log / .token / .done、results.tsv、failed.txt
// 安全：删除前必须 confirm 出确认单（唯一命中该 ID 的行 + 截图 + TOKEN），delete 内部再做一次唯一行校验
import fs from "node:fs"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const S = path.dirname(fileURLToPath(import.meta.url))
const NODE = process.execPath
const argv = process.argv.slice(2)
const AAVID = argv[0] || ""
const QUEUE = argv[1] || ""
if (!AAVID || !QUEUE) { console.log("usage: node batch-copy.mjs <aavid> <queue.txt> [--auto|--approved=TOKEN|--dry]"); process.exit(2) }
if (!fs.existsSync(QUEUE)) { console.log("QUEUE-MISSING " + QUEUE); process.exit(2) }
let MODE = "manual", DRY = 0, APPROVED = ""
for (const a of argv.slice(2)) {
  if (a === "--auto") MODE = "auto"
  else if (a === "--dry") DRY = 1
  else if (a.startsWith("--approved=")) APPROVED = a.slice("--approved=".length)
  else { console.log("ARG-UNKNOWN " + a); process.exit(2) }
}

const W = process.env.QC_WORKDIR || process.cwd()
const BASE = path.basename(QUEUE).replace(/\.[^.]*$/, "")
const ST = path.join(W, "qc", "batch", BASE)
fs.mkdirSync(ST, { recursive: true })
const pad = (n) => String(n).padStart(2, "0")
const now = new Date()
const SUFFIX_DEFAULT = pad(now.getMonth() + 1) + pad(now.getDate())
const iso = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()) }

let ID = "", LOG = ""
function fail(msg) {
  console.log("BATCH-FAIL " + ID + " " + msg)
  try { fs.writeFileSync(path.join(ST, "failed.txt"), ID) } catch (e) {}
  process.exit(3)
}
function run(script, args, env) {
  const r = spawnSync(NODE, [path.join(S, script), ...args], { cwd: W, encoding: "utf8", env: Object.assign({}, process.env, env || {}) })
  const out = (r.stdout || "") + (r.stderr || "")
  if (LOG) { try { fs.appendFileSync(LOG, out) } catch (e) {} }
  return { status: r.status === null ? -1 : r.status, out }
}
function readParams(p) { try { return JSON.parse(fs.readFileSync(p, "utf8")) } catch (e) { return null } }

let N = 0, OKN = 0
for (let line of fs.readFileSync(QUEUE, "utf8").split("\n")) {
  line = line.replace(/\r/g, "")
  if (!line.trim() || line.trim().startsWith("#")) continue
  const f = line.trim().split(/\s+/)
  ID = f[0]
  const SFX = f[1] || SUFFIX_DEFAULT
  const ROI = f[2] || ""
  const MET = f[3] || ""
  if (!ID) continue
  if (fs.existsSync(path.join(ST, ID + ".done"))) { console.log("SKIP-DONE " + ID); continue }
  N++
  LOG = path.join(ST, ID + ".log")
  const PARAMS = path.join(W, "qc", "params-" + ID + ".json")
  const TOKF = path.join(ST, ID + ".token")
  let TOKEN = fs.existsSync(TOKF) ? fs.readFileSync(TOKF, "utf8").trim() : ""
  if (APPROVED && APPROVED === TOKEN) {
    console.log("RESUME-CONFIRMED " + ID + " token=" + TOKEN)
  } else {
    console.log("STEP-CAPTURE " + ID + " suffix=" + SFX + " roi=" + (ROI || "-"))
    fs.writeFileSync(LOG, "")
    const c = run("capture.mjs", [AAVID, ID, PARAMS, SFX])
    if (c.status !== 0) fail("capture 失败（见 " + LOG + "）")
    if (ROI) {
      const j = readParams(PARAMS)
      if (!j) fail("写 ROI 失败（params 读不出）")
      j.roi = ROI
      fs.writeFileSync(PARAMS, JSON.stringify(j, null, 1))
      fs.appendFileSync(LOG, "ROI-SET " + j.roi + "\n")
    }
    if (MET) {
      const j = readParams(PARAMS)
      if (!j) fail("写口径失败（params 读不出）")
      j.metric = MET
      fs.writeFileSync(PARAMS, JSON.stringify(j, null, 1))
      fs.appendFileSync(LOG, "METRIC-SET " + j.metric + "\n")
    }
    const sm = c.out.match(/SUMMARY.*/)
    if (sm) console.log(sm[0])
    if (DRY) { console.log("DRY-CAPTURED " + ID); continue }
    console.log("STEP-CONFIRM " + ID)
    const k = run("copy.mjs", ["confirm", AAVID, ID])
    if (k.status !== 0) fail("confirm 失败（见 " + LOG + "）")
    const tm = (k.out.match(/TOKEN ([0-9a-fA-F]{8,})/) || [])[1] || ""
    if (!tm) fail("确认单 TOKEN 解析失败（日志末尾：" + k.out.slice(-300).replace(/\n/g, " ") + "）")
    TOKEN = tm
    fs.writeFileSync(TOKF, TOKEN)
    console.log("CONFIRM-OK " + ID + " token=" + TOKEN + " shot=" + path.join(W, "qc", "confirm-" + ID + ".png"))
    if (MODE === "manual") {
      console.log("AWAIT-CONFIRM " + ID + " 已出确认图，等用户回「确认删除」后运行：")
      console.log("  node " + path.join(S, "batch-copy.mjs") + " " + AAVID + " " + QUEUE + " --approved=" + TOKEN)
      process.exit(10)
    }
  }
  console.log("STEP-DELETE " + ID)
  const delArgs = MODE === "auto" ? ["delete", AAVID, ID, TOKEN, "--batch"] : ["delete", AAVID, ID, TOKEN]
  const d = run("copy.mjs", delArgs)
  if (d.status !== 0) fail("delete 失败（计划未删或未唯一命中，见 " + LOG + "）")
  console.log("DELETE-OK " + ID)
  const pj = readParams(PARAMS)
  const METRIC = (pj && pj.metric) || ""
  console.log("STEP-ALL " + ID + " metric=" + (METRIC || "24h"))
  const a = run("copy.mjs", ["all", AAVID, PARAMS], METRIC === "1h" ? { QC_METRIC: "1h" } : {})
  const allOut = fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8") : a.out
  const nm = allOut.match(/new-plan (\d{10,})[^\n]*/g) || []
  const lastNew = nm.length ? nm[nm.length - 1] : ""
  const NEWID = (lastNew.match(/new-plan (\d{10,})/) || [])[1] || ""
  const NEWNAME = lastNew ? lastNew.replace(/^new-plan \d{10,} /, "") : ""
  if (a.status !== 0) {
    if (/materials-applied ok/.test(allOut)) console.log("ALL-WARN rc=" + a.status + " 但素材已提交，按成功计")
    else if (NEWID) {
      console.log("ALL-FALLBACK " + ID + " 发布成功但主流程中断，单独补素材 newId=" + NEWID)
      const m = run("copy.mjs", ["materials", AAVID, NEWID, PARAMS])
      if (m.status !== 0) fail("补素材失败（见 " + LOG + "）")
      if (!/materials-applied ok/.test(fs.readFileSync(LOG, "utf8"))) fail("补素材未确认（见 " + LOG + "）")
    } else fail("all 失败且无 new-plan（见 " + LOG + "）")
  }
  console.log("COPY-OK " + ID + " -> " + (NEWID || "?") + " " + (NEWNAME || ""))
  fs.appendFileSync(path.join(ST, "results.tsv"), [ID, NEWID || "", NEWNAME || "", iso()].join("\t") + "\n")
  if (MODE === "auto") {
    const msg = "【复制完成】" + ID + " -> " + (NEWID || "?") + "\n" + (NEWNAME || "") + "\n口径 " + (METRIC || "24h")
    const nt = run("notify-media.mjs", ["--text", msg])
    if (nt.status !== 0) console.log("NOTIFY-ERR 见 " + LOG)
  }
  fs.writeFileSync(path.join(ST, ID + ".done"), "")
  OKN++
}

console.log("BATCH-DONE 处理=" + N + " 成功=" + OKN + " 状态目录=" + ST)
if (fs.existsSync(path.join(ST, "failed.txt"))) { console.log("BATCH-HAS-FAIL " + fs.readFileSync(path.join(ST, "failed.txt"), "utf8").trim()); process.exit(3) }
process.exit(0)
