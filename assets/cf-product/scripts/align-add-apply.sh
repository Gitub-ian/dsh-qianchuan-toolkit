#!/usr/bin/env bash
# 1.1.69 align-add 执行器（bash 版，逻辑与 align-add-apply.ps1 一致）
# 执行单位＝计划：一个计划一次进出——先把该加的号一次加完，再一次性补该计划所有号的素材，
# 然后逐号 record。不加同步等待（用户 2026-12-18：有就是有，没有就是没有）。
# 未成功的计划（加号失败 / 补素材失败 / 素材未就绪）收进末轮统一重试：
# pass1 全跑 → pass2 原样重试 → pass3 重开标签再试 → 仍失败 APPLY-FAIL（exit 2）。
set -u
SELF="$(cd "$(dirname "$0")" && pwd)"
if [ -n "${QC_NODE:-}" ]; then NODE="$QC_NODE"; else NODE="$(command -v node || true)"; fi
if [ -z "${NODE:-}" ]; then echo "ERR 找不到 node：请设置 QC_NODE=<node.exe 全路径>" >&2; exit 3; fi
W="${QC_WORKDIR:-$PWD}"
DAYS="${QC_DAYS:-30}"
export QC_WORKDIR="$W"
mkdir -p "$W/align" "$W/newmat" "$W/qc/apply"
QUEUE="$W/align/apply-queue.tsv"
PQUEUE="$W/align/apply-queue-plan.tsv"
XLSX="${1:-}"
if [ -z "$XLSX" ]; then echo "用法：align-add-apply.sh <对齐表.xlsx> [--only=行号] [--limit=计划数] [--dry]" >&2; exit 3; fi
shift || true
ONLY=""; LIMIT=0; DRY=0
for a in "$@"; do
  case "$a" in
    --only=*) ONLY="${a#--only=}" ;;
    --limit=*) LIMIT="${a#--limit=}" ;;
    --dry) DRY=1 ;;
    *) echo "WARN 未知参数 $a" ;;
  esac
done
QARGS=("$SELF/align-add.mjs" queue "$XLSX" "--out=$QUEUE" "--plan-out=$PQUEUE")
[ -n "$ONLY" ] && QARGS+=("--only=$ONLY")
[ "$LIMIT" -gt 0 ] && QARGS+=("--limit=$LIMIT")
QOUT="$("$NODE" "${QARGS[@]}" 2>&1)"; echo "$QOUT"
JSON="$(printf "%s\n" "$QOUT" | sed -n "s/^QUEUE-JSON //p" | tail -1)"
if [ -z "$JSON" ]; then echo "QUEUE-FAIL no report json"; exit 1; fi
if [ "$DRY" = "1" ]; then echo "DRY plan queue ($PQUEUE):"; cat "$PQUEUE" 2>/dev/null; exit 0; fi

slice_last() { sed -n "s/^$1 //p" "$2" 2>/dev/null | tail -1; }

run_one() {
  local plan="$1" aavid="$2" name="$3" accts="$4" adds="$5" pass="$6"
  local runlog="$W/newmat/align-run-$plan-p$pass.log"
  local ledger="$W/qc/apply/added-$aavid.tsv"
  local todo="" n t
  if [ -n "$adds" ]; then
    IFS="," read -r -a _arr <<< "$adds"
    for n in "${_arr[@]}"; do
      t="$(printf "%s" "$n" | tr -d "[:space:]")"
      [ -z "$t" ] && continue
      if ! grep -qxF "$t" "$ledger" 2>/dev/null; then todo="$todo${todo:+,}$t"; fi
    done
  fi
  if [ -n "$todo" ]; then
    local alog="$W/newmat/addnum-$plan-p$pass.log"
    "$NODE" "$SELF/edit-plan.mjs" run "$aavid" "$plan" "--names=$todo" > "$alog" 2>&1
    if grep -q "save-done" "$alog" && grep -q "ok=true" "$alog"; then
      local k
      IFS="," read -r -a _ta <<< "$todo"
      for k in "${_ta[@]}"; do printf "%s\n" "$k" >> "$ledger"; done
      echo "    ADD-NUM ok [$todo] -> plan $plan"
    else
      echo "    ADD-FAIL [$todo] (see $alog) -> still try materials for the rest"
    fi
  fi
  "$NODE" "$SELF/newmat.mjs" apply "$aavid" "--days=$DAYS" "--plan=$plan" "--acct=$accts" --force > "$runlog" 2>&1
  tail -2 "$runlog" 2>/dev/null | sed "s/^/    /"
  local bad=0 rc a
  IFS="," read -r -a _aa <<< "$accts"
  for a in "${_aa[@]}"; do
    a="$(printf "%s" "$a" | tr -d "[:space:]")"
    [ -z "$a" ] && continue
    local rout
    rout="$("$NODE" "$SELF/align-add.mjs" record "--plan=$plan" "--acct=$a" "--log=$runlog" "--json=$JSON" 2>&1)"
    rc="$(printf "%s\n" "$rout" | sed -n "s/^RECORD-CODE //p" | tail -1)"
    [ -z "$rc" ] && rc=fail
    echo "    [$a] $rc  $(printf "%s\n" "$rout" | sed -n "s/^RECORD //p" | tail -1)"
    [ "$rc" != "done" ] && bad=$((bad + 1))
  done
  return "$bad"
}

pass_run() {
  local pass="$1" file="$2"
  local next="$W/qc/apply/apply-fail-p$pass.tsv"
  rm -f "$next"
  local n=0 ok=0 bad=0 line plan aavid name accts adds rows
  while IFS=$"\t" read -r plan aavid name accts adds rows; do
    [ -z "${plan:-}" ] && continue
    n=$((n + 1))
    echo "[P$pass $n] $plan $name  accts=$accts  add=$adds"
    if run_one "$plan" "$aavid" "$name" "$accts" "${adds:-}" "$pass"; then
      ok=$((ok + 1))
    else
      bad=$((bad + 1))
      printf "%s\t%s\t%s\t%s\t%s\t%s\n" "$plan" "$aavid" "$name" "$accts" "${adds:-}" "${rows:-}" >> "$next"
    fi
  done < "$file"
  echo "PASS$pass plans=$n ok=$ok fail=$bad"
}

pass_run 1 "$PQUEUE"
if [ -s "$W/qc/apply/apply-fail-p1.tsv" ]; then
  C1="$(grep -c . "$W/qc/apply/apply-fail-p1.tsv" || true)"
  echo "PASS2 retry $C1 not-done plan(s) as-is"
  pass_run 2 "$W/qc/apply/apply-fail-p1.tsv"
  if [ -s "$W/qc/apply/apply-fail-p2.tsv" ]; then
    C2="$(grep -c . "$W/qc/apply/apply-fail-p2.tsv" || true)"
    AAVID="$(head -1 "$W/qc/apply/apply-fail-p2.tsv" | cut -f2)"
    echo "PASS3 reopen tab (aavid=$AAVID) then retry $C2 not-done plan(s)"
    "$NODE" "$SELF/reopen-tab.cjs" "$AAVID" 2>&1 || true
    pass_run 3 "$W/qc/apply/apply-fail-p2.tsv"
    if [ -s "$W/qc/apply/apply-fail-p3.tsv" ]; then
      echo "APPLY-FAIL still failing=$(grep -c . "$W/qc/apply/apply-fail-p3.tsv") (need manual)"
      exit 2
    fi
  fi
fi
echo "APPLY-DONE all plans processed (back: node scripts/align-add.mjs back $JSON)"
