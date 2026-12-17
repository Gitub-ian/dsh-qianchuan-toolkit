#!/usr/bin/env bash
# 定点补素材执行器：不 spawn 子进程（沙箱里 node 再 spawn 会被 EPERM）
# 用法：bash scripts/align-add-apply.sh <对齐表.xlsx> [--only=行号,...] [--limit=N]
set -u
XLSX=${1:?用法: align-add-apply.sh <对齐表.xlsx> [align-add 参数...]}
shift || true
SELF=$(cd "$(dirname "$0")" && pwd)
NODE=${QC_NODE:-node}
W=${QC_WORKDIR:-$(pwd)}
DAYS=${QC_DAYS:-30}   # 1.1.55：与 selrule RECENT_DAYS=30 对齐（原来写死 7）
mkdir -p "$W/align" "$W/newmat"
QUEUE="$W/align/apply-queue.tsv"
QOUT=$("$NODE" "$SELF/align-add.mjs" queue "$XLSX" --out="$QUEUE" "$@") || exit 1
printf '%s\n' "$QOUT"
JSON=$(printf '%s\n' "$QOUT" | sed -n 's/^QUEUE-JSON //p' | tail -1)
if [ -z "$JSON" ]; then echo "QUEUE-FAIL 没拿到判定 JSON 路径"; exit 1; fi
n=0; ok=0; bad=0
while IFS=$'\t' read -r pid acct aavid rows name <&3 || [ -n "${pid:-}" ]; do
  [ -z "${pid:-}" ] && continue
  n=$((n+1))
  echo "[$n] $pid $acct ($rows)"
  RUNLOG="$W/newmat/align-run-$pid-$acct.log"
  "$NODE" "$SELF/newmat.mjs" apply "$aavid" --days="$DAYS" --plan="$pid" --acct="$acct" --force > "$RUNLOG" 2>&1
  rc=$?
  tail -6 "$RUNLOG" | sed 's/^/    /'
  if [ $rc -ne 0 ]; then bad=$((bad+1)); echo "    FAIL newmat rc=$rc（已记录，继续下一条）"; continue; fi
  ok=$((ok+1))
  "$NODE" "$SELF/align-add.mjs" record --plan="$pid" --acct="$acct" --log="$RUNLOG" --json="$JSON" "$@" | sed 's/^/    /'
done 3< "$QUEUE"
echo "APPLY-DONE 组=$n 执行成功=$ok 失败=$bad"
[ "$bad" -eq 0 ] || exit 2
