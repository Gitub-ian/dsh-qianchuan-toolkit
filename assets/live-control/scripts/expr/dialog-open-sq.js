// 乘方（campaignType=1）专用变体：弹窗类名 aurora-qc-modal*；「一键调速」组在控量中/可调速时是 liveSpeedContent-*。
// 与同名全域版本并存，由 expr-util.setExprVariant("sq") 在乘方账号轮次自动选用。
(() => {
  const c = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const shown = (e) => { const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return b.width > 100 && b.height > 100 && cs.visibility !== 'hidden' && cs.display !== 'none' }
  return [...document.querySelectorAll('.ovui-modal, [role=dialog], [class*="aurora-qc-modal"]')].some((d) => shown(d) && /调控方式|新建调控任务/.test(c(d.innerText)))
})()
