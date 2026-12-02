// 乘方（campaignType=1）专用变体：弹窗类名 aurora-qc-modal*；「一键调速」组在控量中/可调速时是 liveSpeedContent-*。
// 与同名全域版本并存，由 expr-util.setExprVariant("sq") 在乘方账号轮次自动选用。
(() => {
  const c = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const vis = (e) => { const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return b.width > 20 && b.height > 20 && cs.display !== 'none' && cs.visibility !== 'hidden' }
  const overlays = [...document.querySelectorAll('.ovui-modal,[role=dialog],[class*="aurora-qc-modal"]')].filter(vis).map((e) => c(e.innerText).slice(0, 36))
  return JSON.stringify({
    readyState: document.readyState,
    hasBody: !!document.body,
    url: location.href.slice(0, 80),
    overlays,
    spins: [...document.querySelectorAll('.ovui-spin-spinning,[class*="spin-dot"]')].filter(vis).length,
    mask: [...document.querySelectorAll('.ovui-popup__mask, [class*="aurora-qc-modal-mask"]')].filter(vis).length
  })
})()
