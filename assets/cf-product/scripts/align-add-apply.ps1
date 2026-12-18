param(
  [Parameter(Position=0, Mandatory=$true)][string]$Xlsx,
  [switch]$Dry,
  [string]$Only = "",
  [int]$Limit = 0
)
# 1.1.69 align-add executor (Windows), plan-unit:
#  one plan = one visit: add all needed accounts (one edit-plan) then fill materials for all
#  NOTE: every progress line MUST use Write-Host,否则会被函数返回值吞掉（1.1.69 首次实跑踩过）
#  accounts (one newmat --acct=A,B,C) then record each account. No sync wait: material exists or not.
#  Failures (add fail / record fail / nomat) are collected and retried per plan at the end:
#  pass1 all plans -> pass2 retry not-done plans as-is -> pass3 reopen tab then retry -> APPLY-FAIL.
$ErrorActionPreference = "Continue"
$SELF = Split-Path -Parent $MyInvocation.MyCommand.Path
if ($env:QC_NODE) { $NODE = $env:QC_NODE } else { $NODE = "node" }
if ($env:QC_WORKDIR) { $W = $env:QC_WORKDIR } else { $W = (Get-Location).Path }
if ($env:QC_DAYS) { $DAYS = $env:QC_DAYS } else { $DAYS = "30" }
$env:QC_WORKDIR = $W
New-Item -ItemType Directory -Force -Path "$W/align", "$W/newmat", "$W/qc/apply" | Out-Null
$QUEUE = "$W/align/apply-queue.tsv"
$PQUEUE = "$W/align/apply-queue-plan.tsv"
$qa = @("$SELF/align-add.mjs", "queue", "$Xlsx", "--out=$QUEUE", "--plan-out=$PQUEUE")
if ($Only -ne "") { $qa += "--only=$Only" }
if ($Limit -gt 0) { $qa += "--limit=$Limit" }
$qout = & $NODE @qa 2>&1
$qout | ForEach-Object { "$_" }
$json = (($qout | Where-Object { "$_" -match "^QUEUE-JSON " } | Select-Object -Last 1) -replace "^QUEUE-JSON ", "")
if (-not $json) { "QUEUE-FAIL no report json"; exit 1 }
if ($Dry) { "DRY plan queue ($PQUEUE): plan / aavid / name / accts / addAccts / rows"; Get-Content $PQUEUE -Encoding UTF8 | ForEach-Object { "$_" }; exit 0 }

function Get-AddedNames([string]$aavid) {
  $f = "$W/qc/apply/added-$aavid.tsv"
  $set = New-Object System.Collections.ArrayList
  if (Test-Path $f) { Get-Content $f -Encoding UTF8 | ForEach-Object { if ($_.Trim() -ne "") { [void]$set.Add($_.Trim()) } } }
  return $set
}
function Register-Added([string]$aavid, [string]$name) {
  $f = "$W/qc/apply/added-$aavid.tsv"
  $name | Out-File -FilePath $f -Append -Encoding utf8
}

function Run-One {
  param([string]$planId, [string]$aavid, [string]$name, [string]$acctList, [string]$addList, [int]$pass)
  $runlog = "$W/newmat/align-run-$planId-p$pass.log"
  $added = Get-AddedNames $aavid
  $todo = New-Object System.Collections.ArrayList
  foreach ($n in ($addList -split ",")) {
    $t = "$n".Trim()
    if ($t -ne "" -and -not $added.Contains($t)) { [void]$todo.Add($t) }
  }
  if ($todo.Count -gt 0) {
    $names = $todo -join ","
    $alog = "$W/newmat/addnum-$planId-p$pass.log"
    & $NODE "$SELF/edit-plan.mjs" run $aavid $planId "--names=$names" 2>&1 | Out-File -FilePath $alog -Encoding utf8
    $atxt = ""
    if (Test-Path $alog) { $atxt = (Get-Content $alog -Encoding UTF8 -Raw) }
    if (($atxt -match "save-done") -and ($atxt -match "ok=true")) {
      foreach ($n in $todo) { Register-Added $aavid $n }
      Write-Host "    ADD-NUM ok [$names] -> plan $planId"
    } else {
      Write-Host "    ADD-FAIL [$names] (see $alog) -> still try materials for the rest"
    }
  }
  & $NODE "$SELF/newmat.mjs" apply $aavid "--days=$DAYS" "--plan=$planId" "--acct=$acctList" --force 2>&1 | Out-File -FilePath $runlog -Encoding utf8
  if (Test-Path $runlog) { (Get-Content $runlog -Encoding UTF8 | Select-Object -Last 2) | ForEach-Object { Write-Host ("    " + $_.Trim()) } }
  $bad = 0
  foreach ($a in ($acctList -split ",")) {
    $acct = "$a".Trim()
    if ($acct -eq "") { continue }
    $rout = & $NODE "$SELF/align-add.mjs" record "--plan=$planId" "--acct=$acct" "--log=$runlog" "--json=$json" 2>&1
    $rl = (($rout | Where-Object { "$_" -match "^RECORD " }) | Select-Object -Last 1)
    $rc = ((($rout | Where-Object { "$_" -match "^RECORD-CODE " }) | Select-Object -Last 1) -replace "^RECORD-CODE ", "")
    if (-not $rc) { $rc = "fail" }
    Write-Host "    [$acct] $rc  $rl"
    if ($rc -ne "done") { $bad++ }
  }
  return $bad
}

function Pass-Run {
  param([int]$pass, [string]$file)
  $next = "$W/qc/apply/apply-fail-p$pass.tsv"
  if (Test-Path $next) { Remove-Item $next -Force }
  $n = 0; $ok = 0; $bad = 0
  $lines = Get-Content $file -Encoding UTF8 | Where-Object { $_.Trim() -ne "" }
  foreach ($line in $lines) {
    $f = $line -split "`t"
    if ($f.Count -lt 4) { continue }
    $planId = $f[0]; $aavid = $f[1]; $name = $f[2]; $acctList = $f[3]
    $addList = ""
    if ($f.Count -ge 5) { $addList = $f[4] }
    $n++
    "[P$pass $n] $planId $name  accts=$acctList  add=$addList"
    $b = Run-One -planId $planId -aavid $aavid -name $name -acctList $acctList -addList $addList -pass $pass
    if ($b -eq 0) { $ok++ } else { $bad++; $line | Out-File -FilePath $next -Append -Encoding utf8 }
  }
  "PASS$pass plans=$n ok=$ok fail=$bad"
}

Pass-Run -pass 1 -file $PQUEUE
$f1 = "$W/qc/apply/apply-fail-p1.tsv"
$c1 = 0
if (Test-Path $f1) { $c1 = (Get-Content $f1 -Encoding UTF8 | Where-Object { $_.Trim() -ne "" } | Measure-Object).Count }
if ($c1 -gt 0) {
  "PASS2 retry $c1 not-done plan(s) as-is"
  Pass-Run -pass 2 -file $f1
  $f2 = "$W/qc/apply/apply-fail-p2.tsv"
  $c2 = 0
  if (Test-Path $f2) { $c2 = (Get-Content $f2 -Encoding UTF8 | Where-Object { $_.Trim() -ne "" } | Measure-Object).Count }
  if ($c2 -gt 0) {
    $aa = ((Get-Content $f2 -Encoding UTF8 | Where-Object { $_.Trim() -ne "" } | Select-Object -First 1) -split "`t")
    "PASS3 reopen tab (aavid=$($aa[1])) then retry $c2 not-done plan(s)"
    & $NODE "$SELF/reopen-tab.cjs" $aa[1] 2>&1 | ForEach-Object { "$_" }
    Pass-Run -pass 3 -file $f2
    $f3 = "$W/qc/apply/apply-fail-p3.tsv"
    $c3 = 0
    if (Test-Path $f3) { $c3 = (Get-Content $f3 -Encoding UTF8 | Where-Object { $_.Trim() -ne "" } | Measure-Object).Count }
    if ($c3 -gt 0) { "APPLY-FAIL still failing=$c3 (need manual, see $f3)"; exit 2 }
  }
}
"APPLY-DONE all plans processed (back: node scripts/align-add.mjs back $json)"
