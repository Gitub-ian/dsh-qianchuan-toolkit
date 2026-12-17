/* 素材-视频表读取（全域 uni-prom/detail → 素材 → 视频）
 * 只读：不点控量、不改数据。返回 JSON 字符串。
 * 顺序保证：按「整体消耗(元)」倒序；不是倒序就点列头（最多 2 次），仍不对则 ok:false。
 */
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const out = { ok: false, reason: '', desc: false, sortClicks: 0, rows: [] }
  const txt = (el) => (el && el.innerText ? el.innerText : '').replace(/\s+/g, ' ').trim()
  const cell = (r, i) => { const td = r.children[i]; return td ? (td.innerText || '').replace(/\s+/g, ' ').trim() : '' }
  const num = (s) => { const v = Number(String(s).replace(/[^0-9.\-]/g, '')); return Number.isFinite(v) ? v : 0 }
  const rowsNow = () => Array.from(document.querySelectorAll('tr')).filter((t) => /素材ID[:：]/.test(t.textContent || ''))
  const clickLeaf = (text) => {
    // 页签文字挂在 oc-new-badge 上（"素材"），点它的容器才切页签
    for (const el of document.querySelectorAll('[class*=oc-new-badge]')) {
      if ((el.textContent || '').trim() === text) { const box = el.closest('[role=tab],li,div'); (box || el).click(); return true }
    }
    for (const el of document.querySelectorAll('div,span,a')) {
      if (el.children.length === 0 && (el.textContent || '').trim() === text) { el.click(); return true }
    }
    return false
  }
  // 1) 若还在「数据」页签，点「素材」
  if (!rowsNow().length) { clickLeaf('素材'); await sleep(1200) }
  for (let i = 0; i < 12 && !rowsNow().length; i++) await sleep(500)
  let rows = rowsNow()
  if (!rows.length) { out.reason = 'no-rows'; return JSON.stringify(out) }
  // 2) 列索引（thead th 与 td 差一列：td[0] 是勾选框）
  const ths = Array.from(document.querySelectorAll('thead th')).map((t) => (t.innerText || '').replace(/\s+/g, ' ').trim())
  const iName = 1
  // thead 第一列是空表头（勾选框），所以 td 索引 = th 索引，不加 1
  let iCost = ths.findIndex((t) => t.indexOf('整体消耗') === 0)
  let iRoi = ths.findIndex((t) => t.indexOf('1小时净成交ROI') === 0)
  if (iCost <= 0) iCost = 10
  if (iRoi <= 0) iRoi = 12
  const costs = () => rowsNow().map((r) => num(cell(r, iCost)))
  const isDesc = () => { const c = costs(); for (let i = 1; i < c.length; i++) if (c[i] > c[i - 1]) return false; return c.length > 0 }
  // 3) 确保按整体消耗倒序
  while (!isDesc() && out.sortClicks < 2) {
    const th = Array.from(document.querySelectorAll('thead th')).find((x) => (x.innerText || '').indexOf('整体消耗') === 0)
    if (!th) break
    th.click(); out.sortClicks++; await sleep(1200)
  }
  out.desc = isDesc()
  if (!out.desc) { out.reason = 'sort-failed'; out.costs = costs().slice(0, 5); return JSON.stringify(out) }
  // 3.5) 等数据落格：骨架屏时行是有的、数字还没渲染（全 0），最多等 15 秒
  const sumCost = () => costs().reduce((a, b) => a + b, 0)
  for (let i = 0; i < 30 && sumCost() === 0; i++) await sleep(500)
  out.zeroData = sumCost() === 0
  if (out.zeroData) { out.reason = 'zero-data'; out.costs = costs(); return JSON.stringify(out) }
  // 4) 读行
  for (const r of rowsNow()) {
    const nameCell = (r.children[iName] && r.children[iName].innerText) || ''
    const idm = nameCell.match(/素材ID[:：]\s*(\d+)/)
    const name = nameCell.split('\n')[0].trim()
    out.rows.push({
      name,
      id: idm ? idm[1] : '',
      cost: num(cell(r, iCost)),
      roi: num(cell(r, iRoi)),
      status: cell(r, 3),
      chase: cell(r, 7),
      type: cell(r, 8),
    })
  }
  out.totalText = txt(document.querySelector('tbody')) ? '' : ''
  out.ok = out.rows.length > 0
  return JSON.stringify(out)
})()
