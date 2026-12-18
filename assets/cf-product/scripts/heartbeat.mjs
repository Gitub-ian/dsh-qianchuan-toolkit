#!/usr/bin/env node
// 心跳监控（1.1.65，替代 heartbeat.sh）：长任务每 N 秒打一条 HEARTBEAT；日志超过 N 秒没增长就打 HEARTBEAT-STALE。
// 用法：node scripts/heartbeat.mjs <日志文件> [间隔秒=300]
// 说明：常驻循环，跑在后台，任务结束 kill 掉；只读日志，不碰页面。
import fs from "node:fs"
const LOG = process.argv[2]
const IV = Math.max(30, Number(process.argv[3] || 300) || 300)
if (!LOG) { console.log("用法：node scripts/heartbeat.mjs <日志文件> [间隔秒=300]"); process.exit(2) }
let last = -1
const hhmmss = () => new Date().toTimeString().slice(0, 8)
const tick = () => {
  try {
    if (!fs.existsSync(LOG)) { console.log("HEARTBEAT " + hhmmss() + " 日志不存在: " + LOG); return }
    const st = fs.statSync(LOG)
    const gap = Math.round((Date.now() - st.mtimeMs) / 1000)
    console.log("HEARTBEAT " + hhmmss() + " size=" + st.size + " idle=" + gap + "s")
    if (st.size === last && gap >= IV) console.log("HEARTBEAT-STALE 已 " + gap + "s 没有新日志（>" + Math.round(IV / 60) + " 分钟）→ 按卡住处理：截图 + 四段汇报")
    last = st.size
  } catch (e) { console.log("HEARTBEAT-ERR " + String(e && e.message).slice(0, 120)) }
}
tick()
setInterval(tick, IV * 1000)
