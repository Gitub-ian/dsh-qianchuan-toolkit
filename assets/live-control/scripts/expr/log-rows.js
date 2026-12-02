// 纯读：不点击、不等待，只把当前 DOM 里的日志表格读出来（配合 log-tab-click.js 两段式使用）。
(() => {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const trs = [...document.querySelectorAll('tbody tr')].filter((t) => t.querySelectorAll('td').length >= 4)
  const list = trs.slice(0, 8).map((t) => {
    const td = [...t.querySelectorAll('td')].map((x) => clean(x.innerText))
    return { time: td[0], type: td[1], content: td[2], operator: td[3] || '' }
  })
  return JSON.stringify({ url: location.href.slice(0, 120), hasOp: document.body.innerText.includes('操作时间'), rows: list })
})()