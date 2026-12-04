// matlib.mjs —— 在投素材库（素材库表单）写入器
// newmat 补素材、copy.mjs 复制计划 共用同一文件格式：align/matlib/plan-<计划ID>.json
import fs from 'node:fs'
import path from 'node:path'

export const matlibDir = () => path.join(process.env.QC_WORKDIR || process.cwd(), 'align', 'matlib')

// 按抖音号合并写入：本次读到的号覆盖旧的，本次没读到的号保留（复制中途某号没打开也不会抹掉已有数据）
export function saveMatlib(lib) {
  try {
    const dir = matlibDir()
    fs.mkdirSync(dir, { recursive: true })
    const f = path.join(dir, 'plan-' + lib.planId + '.json')
    let prev = null
    try { prev = JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { prev = null }
    const prevByName = new Map()
    const prevAll = new Set()
    if (prev && Array.isArray(prev.awemes)) for (const a of prev.awemes) { prevByName.set(String(a.name || ''), a); for (const c of (a.cards || [])) prevAll.add(String(c.vid)) }
    const byName = new Map(prevByName)
    for (const a of (lib.awemes || [])) byName.set(String(a.name || ''), a)
    // 版本对比只在「本次读到的号」范围内做，避免没读到的号被误判成删除
    const visitedPrev = new Set()
    const visitedNow = new Set()
    for (const a of (lib.awemes || [])) {
      for (const c of (a.cards || [])) visitedNow.add(String(c.vid))
      const p = prevByName.get(String(a.name || ''))
      if (p) for (const c of (p.cards || [])) visitedPrev.add(String(c.vid))
    }
    let added = 0, removed = 0
    for (const v of visitedNow) if (!visitedPrev.has(v) && !prevAll.has(v)) added++
    for (const v of visitedPrev) if (!visitedNow.has(v)) removed++
    let cards = 0, sel = 0
    for (const a of byName.values()) for (const c of (a.cards || [])) { cards++; if (c.sel) sel++ }
    lib.awemes = [...byName.values()]
    lib.diff = { prev: prevAll.size, added, removed, cards, sel }
    const tmp = f + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(lib, null, 1))
    fs.renameSync(tmp, f)
    return { ok: true, file: f, log: 'LIB-SYNC plan=' + lib.planId + ' awemes=' + lib.awemes.length + ' cards=' + cards + ' sel=' + sel + ' prev=' + prevAll.size + ' added=' + added + ' removed=' + removed }
  } catch (e) {
    return { ok: false, log: 'LIB-ERR ' + (lib && lib.planId) + ' ' + String(e.message).slice(0, 120) }
  }
}