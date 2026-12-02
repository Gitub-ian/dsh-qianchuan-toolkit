// 只负责点「日志」tab，立刻返回：点击会让千川 SPA 换路由、销毁执行上下文，
// 所以不能在同一个 evaluate 里等日志表格出来（会卡到 CDP 超时）。
(() => {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const tab = [...document.querySelectorAll('div,span,a,li')].filter((e) => e.children.length === 0 && clean(e.innerText) === '日志')[0]
  if (!tab) return 'NO_TAB'
  tab.click()
  return 'CLICKED'
})()