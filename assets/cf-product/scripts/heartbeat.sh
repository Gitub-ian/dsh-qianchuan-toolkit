#!/usr/bin/env bash
# 心跳监控（1.1.55）：长任务每 ${IV} 秒打一条心跳；日志超过间隔没有增长就报 STALE。
# 用法：bash scripts/heartbeat.sh <日志文件> [间隔秒=300]
# 说明：本身是常驻循环，跑在后台；任务结束就 kill 掉。只读日志，不碰页面。
set -u
LOG=${1:?用法: heartbeat.sh <日志文件> [间隔秒]}
IV=${2:-300}
last=""
while :; do
  if [ -f "$LOG" ]; then
    sz=$(wc -c < "$LOG" | tr -d ' ')
    mt=$(date -r "$LOG" +%s 2>/dev/null || echo 0)
    now=$(date +%s)
    gap=$((now - mt))
    echo "HEARTBEAT $(date '+%H:%M:%S') size=$sz idle=${gap}s"
    if [ "$sz" = "$last" ] && [ "$gap" -ge "$IV" ]; then
      echo "HEARTBEAT-STALE 已 ${gap}s 没有新日志（>$((IV/60)) 分钟）→ 按卡住处理：截图 + 四段汇报"
    fi
    last=$sz
  else
    echo "HEARTBEAT $(date '+%H:%M:%S') 日志不存在: $LOG"
  fi
  sleep "$IV"
done
