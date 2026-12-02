// 乘方（campaignType=1）专用变体：弹窗类名 aurora-qc-modal*；「一键调速」组在控量中/可调速时是 liveSpeedContent-*。
// 乘方弹窗是两段式：先选「调控工具」卡片（一键调速/素材人群追投/搜索抢首屏），点「一键调速」后才出现「调控方式」单选与预算/时长输入。
(async () => {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const shown = (e) => { const b = e.getBoundingClientRect(); return b.width > 100 && b.height > 100 && getComputedStyle(e).display !== 'none' }
  const visIn = (e) => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none'
  const hit = (e) => { const b = e.getBoundingClientRect(); if (!b.width) return false; const t = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!t && (t === e || e.contains(t)) }
  const radioOf = (d) => [...d.querySelectorAll('[class*=radio-item]')].filter((r) => clean(r.innerText) === '一键控量')[0] || null
  const cands = () => [...document.querySelectorAll('.ovui-modal, [class*="aurora-qc-modal"]')].filter((d) => shown(d) && /调控方式|新建调控任务/.test(clean(d.innerText)))
  const first = cands()
  if (!first.length) return JSON.stringify({ err: 'NO_DIALOG', cands: 0 })
  let dlg = first.filter((d) => radioOf(d))[0] || null
  let stage = 'direct'
  // 第一阶段：只有工具卡片。点「一键调速」卡片（文案以「一键调速」开头、含「额外付出预算」）
  if (!dlg) {
    const pick = first[first.length - 1]
    const cards = [...pick.querySelectorAll('div')].filter((e) => {
      const t = clean(e.innerText); const b = e.getBoundingClientRect()
      return /^一键调速/.test(t) && t.includes('额外付出预算') && b.width > 120 && b.height > 40 && b.width < 420
    }).sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width)
    const card = cards[0] || null
    if (!card) return JSON.stringify({ err: 'NO_TOOL_CARD', n: first.length })
    card.click()
    stage = 'tool-card'
    for (let i = 0; i < 24 && !dlg; i++) { await wait(150); dlg = cands().filter((d) => radioOf(d))[0] || null }
  }
  if (!dlg) return JSON.stringify({ err: 'NO_KONG_RADIO', stage })
  const kong = radioOf(dlg)
  if (/disabled/.test(String(kong.className))) return JSON.stringify({ err: 'KONG_DISABLED', cls: String(kong.className) })
  kong.click()
  let nums = []
  for (let i = 0; i < 24; i++) {
    await wait(150)
    nums = [...dlg.querySelectorAll('input')].filter((x) => visIn(x) && !/任务名称|ROI/.test(x.placeholder || ''))
    if (nums.length >= 2) break
  }
  if (nums.length < 2) return JSON.stringify({ err: 'NO_INPUTS', n: nums.length, ph: nums.map((i) => i.placeholder) })
  const setInput = (el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    el.focus()
    setter.call(el, String(v))
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.blur()
  }
  setInput(nums[0], '{{BUDGET}}')
  setInput(nums[1], '{{HOURS}}')
  await wait(300)
  const text = clean(dlg.innerText)
  const foot = dlg.querySelector('.ovui-modal__footer, [class*="footer-"]')
  const btns = (foot ? [...foot.querySelectorAll('button')] : [...dlg.querySelectorAll('button')]).filter(visIn)
  const submit = btns.filter((b) => clean(b.innerText) === '提交').reverse().find(hit) || btns.filter((b) => clean(b.innerText) === '提交')[0] || null
  const r = submit ? submit.getBoundingClientRect() : null
  const nameEl = [...dlg.querySelectorAll('input')].filter((i) => /任务名称/.test(i.placeholder || ''))[0]
  return JSON.stringify({
    okMode: /调控(总)?预算/.test(text) && text.includes('调控时长'),
    mode: /调控(总)?预算/.test(text) ? '一键控量' : '一键起量',
    budget: nums[0].value,
    hours: nums[1].value,
    name: nameEl ? nameEl.value : '(自动生成)',
    dlgRect: (() => { const b = dlg.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] })(),
    submitHit: submit ? hit(submit) : false,
    submit: r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null,
    stage,
    tip: text.includes('3～5分钟生效')
  })
})()
