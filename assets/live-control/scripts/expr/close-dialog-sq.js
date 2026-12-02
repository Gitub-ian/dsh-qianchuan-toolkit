// 乘方（campaignType=1）专用变体：弹窗类名 aurora-qc-modal*；「一键调速」组在控量中/可调速时是 liveSpeedContent-*。
// 与同名全域版本并存，由 expr-util.setExprVariant("sq") 在乘方账号轮次自动选用。
(() => {
  const c = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const shown = (e) => { if (!e) return false; const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return b.width > 50 && b.height > 50 && cs.visibility !== 'hidden' && cs.display !== 'none' }
  const d = [...document.querySelectorAll('.ovui-modal, [role=dialog], [class*="aurora-qc-modal"]')].filter((x) => shown(x) && /调控方式|新建调控任务/.test(c(x.innerText)))[0]
  if (!d) return 'none'
  const b = [...d.querySelectorAll('button')].find((x) => c(x.innerText) === '取消')
  if (!b) return 'no-cancel'
  b.click()
  return 'canceled'
})()
