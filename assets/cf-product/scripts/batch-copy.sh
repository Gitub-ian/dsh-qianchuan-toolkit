#!/usr/bin/env bash
# batch-copy.sh —— 一条一条依次复制计划（顺序执行；失败即停，绝不跳过；不猜、不换计划）
#
# 用法：
#   bash batch-copy.sh <aavid> <queue.txt>                  # 常规模式：每条出确认图后停下，等用户回「确认删除」
#   bash batch-copy.sh <aavid> <queue.txt> --approved=TOKEN # 常规模式续跑：带 confirm 的 TOKEN 继续当前这条（删→建→加素材）
#   bash batch-copy.sh <aavid> <queue.txt> --auto           # 批量模式（用户说「批量复制」时）：不等确认，逐条删+建，每条成功推 QQ/企业微信
#   bash batch-copy.sh <aavid> <queue.txt> --dry            # 只抓参数（capture）验证队列/状态，不删不建
#
# 队列文件：每行 计划ID [后缀] [ROI] [口径]；# 开头为注释；后缀缺省=当天 MMDD；口径写 1h 则强制 1 小时净成交（1.1.38）
# 状态目录：$QC_WORKDIR/qc/batch/<队列名>/：<计划ID>.log / .token / .done、results.tsv、failed.txt
# 安全：删除前必须 confirm 出确认单（唯一命中该 ID 的行 + 截图 + TOKEN），delete 内部再做一次唯一行校验
set -u

# 1.1.41（用户 2026-12-16 批准 A）：本机未装系统 node（PATH 里没有），自动在 DSH runtime / 常见安装目录找 node.exe
find_node(){
  local c
  if [ -n "${QC_NODE:-}" ] && [ -x "$QC_NODE" ]; then printf '%s' "$QC_NODE"; return 0; fi
  for c in \
    "$HOME"/.dsh/dsh-runtimes/*/dependencies/node/bin/node.exe \
    /c/Users/*/.dsh/dsh-runtimes/*/dependencies/node/bin/node.exe \
    "/c/Program Files/nodejs/node.exe" \
    "/c/Program Files (x86)/nodejs/node.exe"; do
    [ -x "$c" ] && { printf '%s' "$c"; return 0; }
  done
  c="$(command -v node 2>/dev/null || true)"
  [ -n "$c" ] && { printf '%s' "$c"; return 0; }
  return 1
}
NODE="$(find_node || true)"
[ -z "$NODE" ] && { echo "ERR 找不到 node：请设置 QC_NODE=<node.exe 全路径> 后重试" >&2; exit 3; }
S="$(cd "$(dirname "$0")" && pwd)"
AAVID="${1:-}"; QUEUE="${2:-}"
if [ -z "$AAVID" ] || [ -z "$QUEUE" ]; then
  echo "usage: bash batch-copy.sh <aavid> <queue.txt> [--auto|--approved=TOKEN|--dry]"; exit 2
fi
shift 2
[ -f "$QUEUE" ] || { echo "QUEUE-MISSING $QUEUE"; exit 2; }
MODE="manual"; DRY=0; APPROVED=""
for a in "$@"; do
  case "$a" in
    --auto) MODE="auto" ;;
    --dry) DRY=1 ;;
    --approved=*) APPROVED="${a#--approved=}" ;;
    *) echo "ARG-UNKNOWN $a"; exit 2 ;;
  esac
done

W="${QC_WORKDIR:-$(pwd)}"
BASE="$(basename "$QUEUE")"; BASE="${BASE%.*}"
ST="$W/qc/batch/$BASE"
mkdir -p "$ST"
SUFFIX_DEFAULT="$(date +%m%d)"
N=0; OKN=0

fail() { echo "BATCH-FAIL $ID $1"; echo "$ID" > "$ST/failed.txt"; exit 3; }

# 1.1.23（用户 2026-12-11 批准）：队列改用独立的 fd 3 读，避免循环内 node 子进程继承 stdin 把后续行吃掉（曾导致批量只跑 1 条就 BATCH-DONE 退出）
while IFS= read -r line <&3 || [ -n "$line" ]; do
  line="$(printf "%s" "$line" | tr -d "\r")"
  case "$line" in ""|"#"*) continue ;; esac
  rest="$line"
  ID="$(printf "%s" "$rest" | awk "{print \$1}")"
  SFX="$(printf "%s" "$rest" | awk "{print \$2}")"; [ -n "$SFX" ] || SFX="$SUFFIX_DEFAULT"
  ROI="$(printf "%s" "$rest" | awk "{print \$3}")"
  MET="$(printf "%s" "$rest" | awk "{print \$4}")"
  [ -n "$ID" ] || continue
  if [ -f "$ST/$ID.done" ]; then echo "SKIP-DONE $ID"; continue; fi
  N=$((N+1))
  LOG="$ST/$ID.log"; PARAMS="$W/qc/params-$ID.json"
  TOKEN=""
  [ -f "$ST/$ID.token" ] && TOKEN="$(cat "$ST/$ID.token")"
  if [ -n "$APPROVED" ] && [ "$APPROVED" = "$TOKEN" ]; then
    echo "RESUME-CONFIRMED $ID token=$TOKEN"
  else
    echo "STEP-CAPTURE $ID suffix=$SFX roi=${ROI:--}"
    : > "$LOG"
    "$NODE" "$S/capture.mjs" "$AAVID" "$ID" "$PARAMS" "$SFX" >> "$LOG" 2>&1 || fail "capture 失败（见 $LOG）"
    if [ -n "$ROI" ]; then
      "$NODE" -e "const fs=require(\"fs\");const f=process.argv[1];const j=JSON.parse(fs.readFileSync(f,\"utf8\"));j.roi=process.argv[2];fs.writeFileSync(f,JSON.stringify(j,null,1));console.log(\"ROI-SET \"+j.roi)" "$PARAMS" "$ROI" >> "$LOG" 2>&1 || fail "写 ROI 失败"
    fi
    if [ -n "$MET" ]; then
      "$NODE" -e "const fs=require(\"fs\");const f=process.argv[1];const j=JSON.parse(fs.readFileSync(f,\"utf8\"));j.metric=process.argv[2];fs.writeFileSync(f,JSON.stringify(j,null,1));console.log(\"METRIC-SET \"+j.metric)" "$PARAMS" "$MET" >> "$LOG" 2>&1 || fail "写口径失败"
    fi
    grep -o "SUMMARY.*" "$LOG" | tail -1 || true
    if [ "$DRY" = "1" ]; then echo "DRY-CAPTURED $ID"; continue; fi
    echo "STEP-CONFIRM $ID"
    "$NODE" "$S/copy.mjs" confirm "$AAVID" "$ID" >> "$LOG" 2>&1 || fail "confirm 失败（见 $LOG）"
    TOKEN="$(grep -o "TOKEN [0-9a-fA-F]\{8,\}" "$LOG" | head -1 | awk "{print \$2}")"
    [ -n "$TOKEN" ] || fail "确认单 TOKEN 解析失败（日志末尾：$(tail -c 300 "$LOG" | tr "\n" " ")）"
    printf "%s" "$TOKEN" > "$ST/$ID.token"
    echo "CONFIRM-OK $ID token=$TOKEN shot=$W/qc/confirm-$ID.png"
    if [ "$MODE" = "manual" ]; then
      echo "AWAIT-CONFIRM $ID 已出确认图，等用户回「确认删除」后运行："
      echo "  bash $0 $AAVID $QUEUE --approved=$TOKEN"
      exit 10
    fi
  fi
  echo "STEP-DELETE $ID"
  if [ "$MODE" = "auto" ]; then
    "$NODE" "$S/copy.mjs" delete "$AAVID" "$ID" "$TOKEN" --batch >> "$LOG" 2>&1 || fail "delete 失败（计划未删或未唯一命中，见 $LOG）"
  else
    "$NODE" "$S/copy.mjs" delete "$AAVID" "$ID" "$TOKEN" >> "$LOG" 2>&1 || fail "delete 失败（计划未删或未唯一命中，见 $LOG）"
  fi
  echo "DELETE-OK $ID"
  METRIC=""
  if [ -f "$PARAMS" ]; then
    METRIC="$("$NODE" -e "try{console.log(require(process.argv[1]).metric||\"\")}catch(e){console.log(\"\")}" "$PARAMS" 2>/dev/null)"
  fi
  echo "STEP-ALL $ID metric=${METRIC:-24h}"
  if [ "$METRIC" = "1h" ]; then
    QC_METRIC=1h "$NODE" "$S/copy.mjs" all "$AAVID" "$PARAMS" >> "$LOG" 2>&1; RC=$?
  else
    "$NODE" "$S/copy.mjs" all "$AAVID" "$PARAMS" >> "$LOG" 2>&1; RC=$?
  fi
  NEWID="$(grep -o "new-plan [0-9]\{10,\}" "$LOG" | tail -1 | awk "{print \$2}")"
  NEWNAME="$(grep -o "new-plan [0-9]\{10,\} .*" "$LOG" | tail -1 | sed "s/^new-plan [0-9]\{10,\} //")"
  if [ "$RC" != "0" ]; then
    if grep -q "materials-applied ok" "$LOG"; then
      echo "ALL-WARN rc=$RC 但素材已提交，按成功计"
    elif [ -n "$NEWID" ]; then
      echo "ALL-FALLBACK $ID 发布成功但主流程中断，单独补素材 newId=$NEWID"
      "$NODE" "$S/copy.mjs" materials "$AAVID" "$NEWID" "$PARAMS" >> "$LOG" 2>&1 || fail "补素材失败（见 $LOG）"
      grep -q "materials-applied ok" "$LOG" || fail "补素材未确认（见 $LOG）"
    else
      fail "all 失败且无 new-plan（见 $LOG）"
    fi
  fi
  [ -n "$NEWNAME" ] || NEWNAME="$(grep -o "new-plan.*" "$LOG" | tail -1 || true)"
  echo "COPY-OK $ID -> ${NEWID:-?} ${NEWNAME:-}"
  printf "%s\t%s\t%s\t%s\n" "$ID" "${NEWID:-}" "$NEWNAME" "$(date +%Y-%m-%dT%H:%M:%S)" >> "$ST/results.tsv"
  if [ "$MODE" = "auto" ]; then
    MSG="【复制完成】$ID -> ${NEWID:-?}$(printf "\n")$NEWNAME$(printf "\n")口径 ${METRIC:-24h}"
    "$NODE" "$S/notify-media.mjs" --text "$MSG" >> "$LOG" 2>&1 || echo "NOTIFY-ERR 见 $LOG"
  fi
  touch "$ST/$ID.done"
  OKN=$((OKN+1))
done 3< "$QUEUE"

echo "BATCH-DONE 处理=$N 成功=$OKN 状态目录=$ST"
if [ -f "$ST/failed.txt" ]; then echo "BATCH-HAS-FAIL $(cat "$ST/failed.txt")"; exit 3; fi
exit 0