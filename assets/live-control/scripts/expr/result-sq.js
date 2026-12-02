// 乘方（campaignType=1）专用变体：弹窗类名 aurora-qc-modal*；「一键调速」组在控量中/可调速时是 liveSpeedContent-*。
// 提交后乘方弹窗是淡出动画（aurora-qc-fade-leave），900ms 时往往还在 DOM 里，所以这里轮询到 3.5s。
(async () => {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const shown = (e) => { const b = e.getBoundingClientRect(); return b.width > 100 && b.height > 100 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' }
  const toastOf = () => [...document.querySelectorAll('[class*=message], [class*=toast], [class*=notice]')]
    .filter((e) => e.getBoundingClientRect().width > 0).map((e) => clean(e.innerText)).filter((s) => s && s.length < 40)
  const dlgOf = () => [...document.querySelectorAll('.ovui-modal, [role=dialog], [class*=drawer], [class*="aurora-qc-modal"]')]
    .filter((d) => shown(d) && /调控方式|新建调控任务/.test(clean(d.innerText)))[0] || null
  let toast = toastOf()
  let gone = !dlgOf()
  const t0 = Date.now()
  while (Date.now() - t0 < 3500) {
    if (gone || toast.includes('操作成功')) break
    await wait(250)
    toast = toastOf()
    gone = !dlgOf()
  }
  return JSON.stringify({ toast: [...new Set(toast)].slice(0, 4), dialogGone: gone, ms: Date.now() - t0 })
})()
