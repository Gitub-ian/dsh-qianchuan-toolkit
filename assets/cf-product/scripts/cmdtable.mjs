#!/usr/bin/env node
// 命令表自动生成（1.1.55；1.1.65 给 .sh 加 † 并补「本机替代」表）
// 输出 references/命令表-自动生成.md。只读脚本、只写这一个文件，不碰页面。
// 用法：node scripts/cmdtable.mjs [--dir=scripts目录] [--out=路径]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const argOf = (n, d) => { const p = '--' + n + '='; const h = process.argv.find((x) => x.startsWith(p)); return h ? h.slice(p.length) : d }
const DIR = path.resolve(argOf('dir', path.dirname(fileURLToPath(import.meta.url))))
const OUT = argOf('out', path.join(DIR, '..', 'references', '命令表-自动生成.md'))

const clean = (l) => l
  .replace(/^\s*\/\/\s?/, '')
  .replace(/^\s*\*\s?/, '')
  .replace(/^\s*#\s?/, '')
  .replace(/^\s*['"]\s*/, '')
  .replace(/['"]\s*,?\s*$/, '')
  .replace(/^\s+/, '')
  .replace(/\s+$/, '')

// 只认「node/bash + 脚本名」开头的用法行（允许「用法：」「命令：」前缀），
// 且参数括号必须配平（丢掉跨行续写的半截行），避免把报错文案当命令
const usageOf = (l) => {
  if (l.length >= 260) return ''
  let s = clean(l).replace(/^(?:用法|命令)[：:]\s*/, '')
  if (!/^(?:node|bash)\s+[\w./-]+\.(?:mjs|sh)\b/.test(s)) return ''
  const o = (s.match(/\[/g) || []).length, c = (s.match(/\]/g) || []).length
  return o === c ? s : ''
}

const rows = []
for (const f of fs.readdirSync(DIR).sort()) {
  if (!/\.(mjs|sh)$/.test(f)) continue
  const lines = fs.readFileSync(path.join(DIR, f), 'utf8').split('\n')
  const seen = new Set()
  for (const raw of lines) {
    const s0 = usageOf(raw)
    if (!s0) continue
    const u = s0.replace(/`/g, '\\`').replace(/\|/g, '\\|')
    if (seen.has(u)) continue
    seen.add(u)
    rows.push('| `' + f + (f.endsWith('.sh') ? '` †' : '`') + ' | `' + u + '` |')
  }
}

const md = [
  '# 命令表（自动生成，勿手改）',
  '',
  '> 生成器：`scripts/cmdtable.mjs`（1.1.55）；来源＝各脚本 usage 注释行。',
  '> 与手写手册冲突时，**以脚本实际参数解析为准**；本表只做速查。',
  '> 重新生成：`node scripts/cmdtable.mjs`',
  '',
  '| 脚本 | 用法 |',
  '|---|---|',
  ...rows,
  ...(rows.length ? ['', '> **† ＝ .sh 调度器，需要 bash。本机（Windows + DSH 0.3.x）没有 bash，带 † 的行不可直接运行**，替代见下表。', ''] : []),
  '| 原调度器（需 bash） | 本机替代（node 逐条） |',
  '|---|---|',
  '| flow.sh | 无一条命令版：按手册 6.4 用 align-add.mjs queue --cmds 打印清单再逐条跑 |',
  '| align-add-apply.sh | powershell -NoProfile -ExecutionPolicy Bypass -File scripts/align-add-apply.ps1 <表.xlsx> [-Only=2,3] |',
  '| heartbeat.sh | node scripts/heartbeat.mjs <日志文件> [间隔秒=300] |',
  '| batch-copy.sh | node scripts/batch-copy.mjs <aavid> <queue.txt> [--auto|--approved=TOKEN|--dry] |',
  '',
].join('\n')
fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, md, 'utf8')
console.log('CMDTABLE rows=' + rows.length + ' out=' + OUT)
