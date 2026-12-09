/**
 * run-state.json —— 巡航总开关，唯一权威。
 * mode: running（巡航空转） | paused（全停，任何组件自检后立即退出） | scheduled（只留定时器，到点转 running）
 * 任何巡航组件（watchdog / daily-supervisor / hourly / scheduler）动作前都必须先读这里；
 * 通知层（notify.mjs）也据此静默，避免「用户已暂停却还收到巡航消息」。
 */
import fs from 'node:fs'
import path from 'node:path'

export const MODES = { running: 'running', paused: 'paused', scheduled: 'scheduled' }

export function statePath(home) { return path.join(home, 'run-state.json') }

export function readState(home) {
  try {
    const j = JSON.parse(fs.readFileSync(statePath(home), 'utf8'))
    if (j && typeof j.mode === 'string') return j
  } catch (e) { /* 无文件视为暂停：宁可不动，也不误报 */ }
  return { mode: 'paused' }
}

export function writeState(home, mode, extra = {}) {
  fs.mkdirSync(home, { recursive: true })
  const cur = readState(home)
  const next = { ...cur, ...extra, mode, updatedAt: new Date().toISOString() }
  fs.writeFileSync(statePath(home), JSON.stringify(next, null, 2) + '\n')
  return next
}

export function isRunning(home) { return readState(home).mode === 'running' }
