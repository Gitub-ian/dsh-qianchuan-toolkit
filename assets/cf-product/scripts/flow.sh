#!/usr/bin/env bash
# flow.sh — 一条命令：对齐表 → 加抖音号 → 定点补素材 → 回传表（断点续跑）
# 1.1.56（用户 2026-12-17 批准）：
#   L1 本轮只读一次在投：枚举一次 → 快照文件传全局，之后任何环节不再读列表
#   F1 record 退出码纳入判定（不再假完成）F2 开跑前 9223 预检 F3 前 2 组全败即停
#   F4 连续 2 组同一错误即停 F5 台账 F6 回传表写在投来源 F7 总超时（默认 60 分钟）
#   F8 必须显式 --aavid E1 组失败后逐号只重试该号 1 次 E3 心跳 E4 预算与进度
# 1.1.59（用户 2026-12-17 继续）：
#   E5 收尾自动导「本轮真正补上的计划」素材库增量表并重建 db.json（--no-index / QC_NO_INDEX=1 跳过）
# 1.1.60（用户 2026-12-17「可以」）：
#   E7 组返回 0 但 cand>0 且 clicked<cand（有点不动的卡）→ 解析 ACCT-SEL 的 failed=N，只对 failed>0 的号重试 1 次
# 1.1.61（用户 2026-12-17「清理然后同步发布」）：
#   心跳改阶段心跳（去掉后台 while 子 shell，MSYS 下它会往日志塞 bash -c syntax error）；阶段/每组前后补 HEARTBEAT
# 用法: bash flow.sh <对齐表.xlsx> --aavid=<账户ID> [--only=12,19] [--limit=N] [--pair=计划ID:抖音号] [--force] [--no-index]
# 环境: QC_WORKDIR QC_CDP_PORT QC_NODE QC_SCRIPTS QC_FLOW_MAX_MIN(60) QC_REOPEN QC_LIVE QC_NO_INDEX
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
W="${QC_WORKDIR:-$(pwd)}"
case "$W" in /[a-zA-Z]/*) W="$(printf '%s' "$W" | sed -E 's#^/([a-zA-Z])/#\1:/#')";; esac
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
S="${QC_SCRIPTS:-C:/Users/admin/Documents/deepseek-harness/default-workspace/plugins/dsh-qianchuan-toolkit/assets/cf-product/scripts}"
usage(){
  echo "用法: bash flow.sh <对齐表.xlsx> --aavid=<账户ID> [--only=12,19] [--limit=N] [--pair=计划ID:抖音号] [--force] [--no-index]"
  echo "  说明: --aavid 必填（1.1.56 起不再有默认值，避免跑错账户）；本轮只读一次在投"
  echo "  收尾: 默认只导本轮真正补上素材的计划（增量表 + db.json）；--no-index 跳过收尾索引"
}
XLSX=""; ONLY=""; LIMIT=""; PAIR=""; FORCE=""; AVID="${QC_AVID:-}"; NOINDEX="${QC_NO_INDEX:-}"; PLANS_TOUCHED=""
for a in "$@"; do
  case "$a" in
    --only=*) ONLY="${a#*=}" ;;
    --limit=*) LIMIT="${a#*=}" ;;
    --pair=*) PAIR="${a#*=}" ;;
    --aavid=*) AVID="${a#*=}" ;;
    --force) FORCE=1 ;;
    --no-index) NOINDEX=1 ;;
    --*) ;;
    *) [ -z "$XLSX" ] && XLSX="$a" ;;
  esac
done
if [ -z "$XLSX" ] || [ -z "$AVID" ]; then usage; exit 2; fi
PORT="${QC_CDP_PORT:-9223}"
export QC_WORKDIR="$W" QC_CDP_PORT="$PORT" QC_NOCLOSE=1
TS=$(date +%Y%m%d-%H%M%S)
LOG="$W/qc/apply/flow-$TS.log"
REP="$W/align/rep-$TS.json"
QUEUE="$W/align/apply-queue.tsv"
LEDGER="$W/qc/apply/ledger-$(date +%Y-%m-%d).tsv"
MAX_MIN="${QC_FLOW_MAX_MIN:-60}"
mkdir -p "$W/qc/apply/done" "$W/align"
say(){ echo "$*" | tee -a "$LOG"; }
phase(){ printf '%s' "$*" > "$W/qc/apply/.flow-phase"; }
say "=== FLOW start $(date '+%F %T') table=$XLSX aavid=$AVID"
say "FLOW-MODE only=${ONLY:-全部} limit=${LIMIT:-全部} force=${FORCE:-否}"
say "FLOW-BUDGET 总超时=${MAX_MIN} 分钟（QC_FLOW_MAX_MIN 可改）"
phase "start"
# E3（1.1.61 改）：心跳不再用后台子 shell（MSYS 下 while 子 shell 会被 bash -c 重新解析、往日志里塞语法错误），
# 改为「阶段心跳」：每过 QC_HEARTBEAT_SEC（默认 300 秒）在阶段/每组前后补一条 HEARTBEAT 行，零子进程
HB_EVERY="${QC_HEARTBEAT_SEC:-300}"
LAST_HB=$(date +%s)
hb(){ local now; now=$(date +%s); [ $((now - LAST_HB)) -lt "$HB_EVERY" ] && return 0; LAST_HB=$now; say "HEARTBEAT $(date '+%H:%M:%S') phase=$(cat "$W/qc/apply/.flow-phase" 2>/dev/null || echo '-') log=$(wc -c < "$LOG" 2>/dev/null || echo 0)"; }
T0=$(date +%s)
DEADLINE=$((T0 + MAX_MIN*60))
overtime(){ [ "$(date +%s)" -ge "$DEADLINE" ]; }
# F2：先确认 9223 起得来，避免 2026-12-17 09:11 那种「6 组全失败、10 分钟后才出废表」
say "--- 预检调试端口 $PORT"
if ! curl -s -m 3 "http://127.0.0.1:$PORT/json/version" | grep -q webSocketDebuggerUrl; then
  say "ENV-DOWN 调试端口 $PORT 无响应（curl -m 3 /json/version 失败）"
  say "  处理：提权 PowerShell 执行 qc/dev/launch-9223.ps1（或手起 Chrome）后重跑；不要空跑"
  exit 3
fi
PAGES=$(curl -s -m 3 "http://127.0.0.1:$PORT/json/list" | grep -c '"type": "page"' || true)
QCPG=$(curl -s -m 3 "http://127.0.0.1:$PORT/json/list" | grep -cE 'qianchuan|jinritemai|ad\.oceanengine' || true)
say "ENV-OK port=$PORT pages=$PAGES qianchuan=$QCPG"
[ "$QCPG" -eq 0 ] && say "ENV-WARN 没有千川标签页（pages=$PAGES），后面的操作大概率失败"
# L1（用户 2026-12-17 定）：本轮只读一次在投。读到之后，找计划/加号/补素材/重试/回写/出表都不再读列表
say "--- 枚举在投计划（本轮唯一一次；之后不再读）"
LIVE="${QC_LIVE:-}"
if [ -n "$LIVE" ] && [ -f "$LIVE" ]; then
  say "LIVE-SNAPSHOT $LIVE (显式 QC_LIVE，跳过枚举)"
else
  phase "enum"
  "$NODE" "$S/newmat.mjs" enum "$AVID" >> "$LOG" 2>&1; ERC=$?
  LIVE=$(grep -E 'LIVE-SNAPSHOT ' "$LOG" | tail -1 | sed -E 's/^.*LIVE-SNAPSHOT //' | tr -d '\r')
  if [ -z "$LIVE" ]; then
    LIVE=$("$NODE" -e "const fs=require('fs'),p=process.argv[1];const ls=(fs.existsSync(p)?fs.readdirSync(p):[]).filter(x=>/^plans-live-.*\\\.json$/.test(x)).sort().reverse();for(const x of ls){try{const j=JSON.parse(fs.readFileSync(p+'/'+x,'utf8'));if((j.rows||[]).length){console.log(p+'/'+x);break}}catch(e){}}" "$W/align")
    say "LIVE-SNAPSHOT 回落最新文件 ${LIVE:-无}（enum rc=$ERC）"
  fi
  if [ -z "$LIVE" ]; then
    say "ENV-DOWN 枚举失败且没有任何历史 plans-live；停（不拿素材库历史计划顶替）"
    exit 3
  fi
  say "LIVE-SNAPSHOT $LIVE used=once"
fi
say "$(grep -E 'LIVE-ENUM plans=|LIVE-ENUM-FALLBACK' "$LOG" | tail -1)"
phase "align"
QOUT=$("$NODE" "$S/align-add.mjs" queue "$XLSX" --out="$QUEUE" --json="$REP" --live="$LIVE" ${ONLY:+--only=$ONLY} ${LIMIT:+--limit=$LIMIT} 2>&1)
printf '%s\n' "$QOUT" | tee -a "$LOG"
[ -s "$REP" ] || { say "ERR 没拿到判定 JSON $REP"; exit 3; }
if [ -n "$PAIR" ]; then
  PID="${PAIR%%:*}"; ACCT="${PAIR#*:}"
  printf '%s\t%s\t%s\t\t%s\n' "$PID" "$ACCT" "$AVID" "手动指定" > "$QUEUE"
fi
n=0; ok=0; skip=0; bad=0; addBad=0; recBad=0; heal=0; partBad=0; EARLY=0; SAME_FUSE=0; TIMEOUT=0
LAST_CODE=""; SAME_HITS=0
[ -s "$LEDGER" ] || printf '时间\t计划ID\t抖音号\t状态\tcand\tclicked\tsel\t耗时秒\trecord失败\n' >> "$LEDGER"
mapfile -t QLINES < "$QUEUE"
# 1.1.48（用户 2026-12-16）：同一计划的多个抖音号一次勾完、一次保存，不再一个号开一次编辑页
declare -A ADD_GROUP=()
for line in "${QLINES[@]}"; do
  [ -z "$line" ] && continue
  plan=$(printf '%s' "$line" | cut -f1); acct=$(printf '%s' "$line" | cut -f2)
  [ -z "$plan" ] && continue
  if [ -z "$FORCE" ] && [ -f "$W/qc/apply/done/${plan}__${acct}.done" ]; then
    # F9（1.1.57）：断点命中先核素材库 sel，缺了就删断点重跑（自愈），别再拿假完成的 done 跳过
    if "$NODE" "$S/align-add.mjs" verify --plan="$plan" --acct="$acct" --json="$REP" >> "$LOG" 2>&1; then continue; fi
    say "DONE-STALE plan=$plan 号=$acct 素材库无 sel → 删断点重跑"; rm -f "$W/qc/apply/done/${plan}__${acct}.done"; heal=$((heal+1))
  fi
  HAS=$("$NODE" "$S/acct-in-plan.mjs" "$W/align/matlib/plan-$plan.json" "$acct")
  [ "$HAS" = "1" ] && continue
  if [ -n "${ADD_GROUP[$plan]:-}" ]; then ADD_GROUP[$plan]="${ADD_GROUP[$plan]},$acct"; else ADD_GROUP[$plan]="$acct"; fi
done
for plan in "${!ADD_GROUP[@]}"; do
  if overtime; then TIMEOUT=1; say "FLOW-TIMEOUT 加号阶段超过 ${MAX_MIN} 分钟，停止"; break; fi
  names="${ADD_GROUP[$plan]}"
  cnt=$(printf '%s' "$names" | awk -F, '{print NF}')
  hb
  say "=== ADD 组 plan=$plan 号=$cnt 个: $names"
  phase "add:$plan"
  # 1.1.55（用户 2026-12-17 选 2-A）：第 1 次失败原样重试；第 2 次失败 → 重开标签、只重试该条；仍失败留人工
  aok=0
  for att in 1 2 3; do
    if [ "$att" -eq 3 ]; then
      say "ADD-TAB_BROKEN plan=$plan 连续 2 次失败 → 重开标签后只重试该条"
      REOPEN="${QC_REOPEN:-$S/reopen-tab.cjs}"
      [ -f "$REOPEN" ] || REOPEN="$W/qc/dev/reopen-tab.cjs"
      if [ -f "$REOPEN" ]; then "$NODE" "$REOPEN" "$AVID" 2>&1 | tee -a "$LOG"; sleep 3; else say "ADD-REOPEN 缺 $REOPEN，无法重开标签"; break; fi
    fi
    AOUT=$("$NODE" "$S/edit-plan.mjs" run "$AVID" "$plan" --names="$names" 2>&1)
    arc=$?
    printf '%s\n' "$AOUT" > "$W/qc/apply/edit-${plan}-att${att}.log"
    printf '%s\n' "$AOUT" | grep -E "drawer-init|acct-applied|scroll-bottom|save-cands|save-fallback|save-done|ERR" | tee -a "$LOG"
    # 1.1.48（用户 2026-12-16 定）：只有「保存真的成功、页面跳回列表」（save-done ok=true）才算加号成功
    if [ "$arc" -eq 0 ] && printf '%s' "$AOUT" | grep -q "save-done.*ok=true"; then aok=1; break; fi
    say "ADD 失败 plan=$plan 第${att}次 rc=$arc（见 qc/apply/edit-${plan}-att${att}.log）"
  done
  if [ "$aok" -eq 1 ]; then say "ADD ok plan=$plan 号=[$names]"; PLANS_TOUCHED="$PLANS_TOUCHED,$plan"; else addBad=$((addBad+1)); say "ADD-FAIL 需人工 plan=$plan 号=[$names]"; fi
done
# 1.1.50（用户 2026-12-16）：同一计划下的抖音号用一次 newmat --acct=A,B 补完，不再一个号开一次
declare -A MAT_GROUP=()
for line in "${QLINES[@]}"; do
  [ -z "$line" ] && continue
  plan=$(printf '%s' "$line" | cut -f1); acct=$(printf '%s' "$line" | cut -f2)
  [ -z "$plan" ] && continue
  if [ -z "$FORCE" ] && [ -f "$W/qc/apply/done/${plan}__${acct}.done" ]; then
    if "$NODE" "$S/align-add.mjs" verify --plan="$plan" --acct="$acct" --json="$REP" >> "$LOG" 2>&1; then skip=$((skip+1)); continue; fi
    say "DONE-STALE plan=$plan 号=$acct 素材库无 sel → 删断点重跑"; rm -f "$W/qc/apply/done/${plan}__${acct}.done"; heal=$((heal+1))
  fi
  if [ -n "${MAT_GROUP[$plan]:-}" ]; then MAT_GROUP[$plan]="${MAT_GROUP[$plan]},$acct"; else MAT_GROUP[$plan]="$acct"; fi
done
NG=${#MAT_GROUP[@]}
say "BUDGET 组=$NG 预计 $((NG*3))-$((NG*5)) 分钟（3-5 分钟/组，总超时 ${MAX_MIN} 分钟）"
classify(){ local f="$1"; if grep -q '连不上调试端口' "$f" 2>/dev/null; then echo ENV_DOWN; elif grep -q 'OUT-OF-VIEW' "$f" 2>/dev/null; then echo CARD; elif grep -qE '提交后素材弹窗没关闭|POPUP-CLOSED 0' "$f" 2>/dev/null; then echo POPUP; elif grep -q 'save-done.*ok=false' "$f" 2>/dev/null; then echo SAVE; else echo OTHER; fi; }
phase "mat"
for plan in "${!MAT_GROUP[@]}"; do
  if overtime; then TIMEOUT=1; say "FLOW-TIMEOUT 补素材阶段超过 ${MAX_MIN} 分钟，停止"; break; fi
  accs="${MAT_GROUP[$plan]}"
  aavid=$(printf '%s\n' "${QLINES[@]}" | awk -F'\t' -v p="$plan" '$1==p {print $3; exit}')
  [ -z "$aavid" ] && aavid="$AVID"
  n=$((n+1))
  cnt=$(printf '%s' "$accs" | awk -F, '{print NF}')
  hb
  say "=== MAT 组 [$n/$NG] plan=$plan 号=$cnt 个: $accs"
  phase "mat:$plan"
  T_G=$(date +%s)
  MLOG="$W/qc/apply/mat-${plan}.log"
  "$NODE" "$S/newmat.mjs" apply "$aavid" --days=30 --plan="$plan" --acct="$accs" --force > "$MLOG" 2>&1
  rcM=$?
  grep -E "ACCT-FILTER|ACCT-SEL|LIB-SYNC|SUBMIT|DONE " "$MLOG" | tee -a "$LOG"
  cand=$(grep -o 'cand=[0-9]*' "$MLOG" | tail -1 | cut -d= -f2); clicked=$(grep -o 'clicked=[0-9]*' "$MLOG" | tail -1 | cut -d= -f2)
  [ -z "$cand" ] && cand=0; [ -z "$clicked" ] && clicked=0
  IFS=',' read -r -a ACCS <<< "$accs"
  declare -A ACCT_OK=()
  if [ "$rcM" -eq 0 ] && { [ "$cand" -eq 0 ] || [ "$clicked" -ge "$cand" ]; }; then
    for a in "${ACCS[@]}"; do ACCT_OK[$a]=1; done
  elif [ "$rcM" -eq 0 ]; then
    # E7（1.1.60，用户 2026-12-17「可以」）：组成功但候选没勾完 → 只重试 failed>0 的号 1 次（不再整组重来）
    say "MAT-PARTIAL plan=$plan cand=$cand clicked=$clicked（有点不动的卡）→ 只重试 failed>0 的号 1 次"
    declare -A PFAIL=()
    while IFS=$'\t' read -r fa fan; do
      [ -z "${fan:-}" ] && continue
      [ "${fa:-0}" -gt 0 ] || continue
      PFAIL[$fan]="$fa"
    done < <(awk '/ACCT-SEL /{s=$0; sub(/^\[[0-9:]*\] ACCT-SEL /,"",s); sub(/ clicked=.*/,"",s); f=$0; sub(/.* failed=/,"",f); if(f ~ /^[0-9]+$/) print f"\t"s}' "$MLOG")
    if [ "${#PFAIL[@]}" -eq 0 ]; then
      say "MAT-PARTIAL plan=$plan 没解析到 failed>0 的号 → 整组按成功记（回传表如实写未勾上）"
      for a in "${ACCS[@]}"; do ACCT_OK[$a]=1; done
    else
      for a in "${!PFAIL[@]}"; do
        RL="$W/qc/apply/mat-${plan}-${a}-part.log"
        "$NODE" "$S/newmat.mjs" apply "$aavid" --days=30 --plan="$plan" --acct="$a" --force > "$RL" 2>&1
        rcP=$?
        pc=$(grep -o 'cand=[0-9]*' "$RL" | tail -1 | cut -d= -f2); pk=$(grep -o 'clicked=[0-9]*' "$RL" | tail -1 | cut -d= -f2)
        [ -z "$pc" ] && pc=0; [ -z "$pk" ] && pk=0
        if [ "$rcP" -eq 0 ]; then
          ACCT_OK[$a]=1; say "MAT-PARTIAL-OK plan=$plan 号=$a（failed=${PFAIL[$a]} → 重试后 cand=$pc clicked=$pk）"
        else
          ACCT_OK[$a]=0; partBad=$((partBad+1)); say "MAT-PARTIAL-FAIL plan=$plan 号=$a rc=$rcP（见 $RL）"
        fi
      done
      for a in "${ACCS[@]}"; do [ -n "${PFAIL[$a]:-}" ] || ACCT_OK[$a]=1; done
    fi
  else
    # E1（用户 2026-12-17 批准）：整组失败不再整组重来，逐号只重试该号 1 次
    say "MAT-RETRY plan=$plan 组失败 rc=$rcM → 逐号重试 1 次（不再整组重来）"
    for a in "${ACCS[@]}"; do
      RL="$W/qc/apply/mat-${plan}-${a}.log"
      "$NODE" "$S/newmat.mjs" apply "$aavid" --days=30 --plan="$plan" --acct="$a" --force > "$RL" 2>&1
      rcA=$?
      grep -E "LIB-SYNC|DONE " "$RL" >> "$LOG" 2>/dev/null || true
      if [ "$rcA" -eq 0 ]; then ACCT_OK[$a]=1; say "MAT-RETRY-OK plan=$plan 号=$a"; else ACCT_OK[$a]=0; say "MAT-RETRY-FAIL plan=$plan 号=$a rc=$rcA"; fi
    done
  fi
  gok=0; gbad=0; grec=0
  for acct in "${ACCS[@]}"; do
    RLOG="$W/qc/apply/rec-${plan}-${acct}.log"
    "$NODE" "$S/align-add.mjs" record --plan="$plan" --acct="$acct" --log="$MLOG" --json="$REP" > "$RLOG" 2>&1
    rcR=$?
    cat "$RLOG" >> "$LOG"
    # F1（1.1.56）：record 失败不算成功、不写断点，避免「假完成」让断点跳过该组
    if [ "${ACCT_OK[$acct]:-0}" = "1" ] && [ "$rcR" -eq 0 ]; then : > "$W/qc/apply/done/${plan}__${acct}.done"; ok=$((ok+1)); gok=$((gok+1)); else bad=$((bad+1)); gbad=$((gbad+1)); [ "$rcR" -ne 0 ] && { recBad=$((recBad+1)); grec=$((grec+1)); say "RECORD-FAIL plan=$plan 号=$acct rc=$rcR（见 ${RLOG}）"; }; fi
  done
  cand=$(grep -o 'cand=[0-9]*' "$MLOG" | tail -1 | cut -d= -f2)
  clicked=$(grep -o 'clicked=[0-9]*' "$MLOG" | tail -1 | cut -d= -f2)
  sel=$(grep -o 'sel=[0-9]*' "$MLOG" | tail -1 | cut -d= -f2)
  [ -z "$cand" ] && cand=0; [ -z "$clicked" ] && clicked=0; [ -z "$sel" ] && sel=0
  gst="ok"; [ "$gok" -eq 0 ] && gst="fail"
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date '+%F %T')" "$plan" "$accs" "$gst" "$cand" "$clicked" "$sel" "$(( $(date +%s) - T_G ))" "$grec" >> "$LEDGER"
  say "MAT 组结果 plan=$plan 成功=$gok 失败=$gbad record失败=$grec cand=$cand clicked=$clicked sel=$sel"
  [ "$gok" -gt 0 ] && PLANS_TOUCHED="$PLANS_TOUCHED,$plan"
  if [ "$gok" -eq 0 ]; then
    code=$(classify "$MLOG")
    if [ "$code" = "$LAST_CODE" ]; then SAME_HITS=$((SAME_HITS+1)); else LAST_CODE="$code"; SAME_HITS=1; fi
    say "MAT-ERRCODE plan=$plan code=$code 连续=$SAME_HITS"
    if [ "$SAME_HITS" -ge 2 ]; then SAME_FUSE=1; say "FUSE-SAME 连续 2 组同一错误 code=$code"; break; fi
  else
    LAST_CODE=""; SAME_HITS=0
  fi
  # F3（1.1.56）：前 2 组全败就停，不再把剩下的组跑成废表
  if [ "$n" -ge 2 ] && [ "$ok" -eq 0 ] && [ "$bad" -ge 2 ]; then
    EARLY=1; say "FUSE-EARLY 前 $n 组全败（成功=0 失败=$bad）→ 停，截图 + 四段汇报"; break
  fi
  [ $((n % 5)) -eq 0 ] && say "PROGRESS $n/$NG 成功=$ok 失败=$bad"
done
phase "back"
OUT="$W/align/定点补素材-回传-$(date +%Y%m%d-%H%M%S).xlsx"
"$NODE" "$S/align-add.mjs" back "$REP" --out="$OUT" 2>&1 | tee -a "$LOG"
DUR=$(( $(date +%s) - T0 ))
say "=== FLOW-DONE 组=$n 成功=$ok 跳过=$skip 自愈=$heal 失败=$bad 回写失败=$recBad 部分重试失败=$partBad 加号失败=$addBad 用时=${DUR}s"
hb
say "LEDGER $LEDGER"
say "LIVE-SNAPSHOT $LIVE used=once"
say "BACK $OUT"
# E5（1.1.59）：收尾只导本轮真正动过的计划，避免每轮全量 136 计划；当日全量表仍可手动跑
if [ -z "$NOINDEX" ]; then
  IDS=$(printf '%s\n' "$PLANS_TOUCHED" | tr ',' '\n' | grep -E '^[0-9]+' | grep -v '[^0-9]' | sort -u | paste -sd, -)
  if [ -n "$IDS" ]; then
    phase "index"
    IDX="$W/align/素材库表单-$(date +%Y-%m-%d)-增量-$(date +%H%M%S).xlsx"
    "$NODE" "$S/matlib-xlsx.mjs" --only="$IDS" --out="$IDX" 2>&1 | tee -a "$LOG" | tail -2
    say "INDEX 本轮计划=$IDS 增量表=$IDX"
    "$NODE" "$S/db.mjs" build 2>&1 | tee -a "$LOG" | tail -2
    say "DB 重建完成（db.json）"
  else
    say "INDEX 本轮没有真正补上的计划，跳过增量表与 db 重建"
  fi
else
  say "INDEX 已跳过（--no-index / QC_NO_INDEX=1）"
fi
say "LOG $LOG"
if [ "$EARLY" -eq 1 ]; then say "FUSE-EARLY exit=4"; exit 4; fi
if [ "$SAME_FUSE" -eq 1 ]; then say "FUSE-SAME exit=5 code=$LAST_CODE"; exit 5; fi
if [ "$TIMEOUT" -eq 1 ]; then say "FUSE-TIMEOUT exit=6 已到 ${MAX_MIN} 分钟（断点已保留，可重跑续）"; exit 6; fi
# 1.1.55（用户 2026-12-17 定）：零成功熔断——成功=0 且失败≥2 立即停（多半是浏览器没起或标签页坏）
if [ "$ok" -eq 0 ] && [ $((bad+addBad)) -ge 2 ]; then
  say "FUSE-ZERO 成功=0 失败=$((bad+addBad))（补素材失败=$bad 加号失败=$addBad）→ 停，截图 + 四段汇报"
  exit 4
fi
exit 0
