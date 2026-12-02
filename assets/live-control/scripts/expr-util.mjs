import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = path.dirname(fileURLToPath(import.meta.url))

/**
 * 页面注入片段的「变体」开关。
 * 千川两条产品线的调控弹窗 DOM 类名不同：
 *   全域（uni-prom）→ .ovui-modal
 *   乘方（overall-prom?campaignType=1）→ .aurora-qc-modal*
 * 基础片段只认全域；乘方账号轮次由 setExprVariant('sq') 切到 expr/<name>-sq.js。
 * 没有对应变体文件时自动回退到基础片段（例如日志核对类片段，两条线共用）。
 */
let VARIANT = ''
export function setExprVariant(v) { VARIANT = String(v || '') }
export function exprVariant() { return VARIANT }

/** 读 expr/<name> 并按 {{KEY}} 替换占位符。 */
export function expr(name, subs) {
  let file = name
  if (VARIANT) {
    const cand = String(name).replace(/\.js$/, '-' + VARIANT + '.js')
    if (fs.existsSync(path.join(HERE, 'expr', cand))) file = cand
  }
  let src = fs.readFileSync(path.join(HERE, 'expr', file), 'utf8')
  for (const [k, v] of Object.entries(subs || {})) src = src.split(k).join(String(v))
  return src
}
