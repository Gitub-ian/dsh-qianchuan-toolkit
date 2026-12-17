// 1.1.58 F11：cf-product 统一 CDP 入口——listPages/connect 失败自动重试 1 次（QC_CDP_TRIES 可配）。
// 不改 assets/live-control/scripts/cdp-lib.mjs（那边另有会话在改），只在本技能内包一层。
// 重试日志：CDP-RETRY <label> 第i/N次失败：<原因>；最终仍失败抛最后一次错误。
import { connect as rawConnect, listPages as rawListPages } from '../../live-control/scripts/cdp-lib.mjs'

const TRIES = Math.max(1, Number(process.env.QC_CDP_TRIES || 2) || 2)
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms))
const hhmmss = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) }

async function withRetry(label, fn) {
  let last
  for (let i = 1; i <= TRIES; i++) {
    try { return await fn() }
    catch (e) {
      last = e
      console.log('[' + hhmmss() + '] CDP-RETRY ' + label + ' 第' + i + '/' + TRIES + '次失败：' + String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 160))
      if (i < TRIES) await sleepMs(1200 * i)
    }
  }
  throw last
}

export const listPages = () => withRetry('listPages', () => rawListPages())
export const connect = (match = 'jinritemai', opts = {}) => withRetry('connect ' + match, () => rawConnect(match, opts))
export { cdpPort, browserSend, createTab, closeTab, sleep, CdpError } from '../../live-control/scripts/cdp-lib.mjs'
