// 1.1.57 F12：关掉千川标签并按账户重开（flow 加号第 2 次失败时调用）
// 用法: node reopen-tab.cjs <aavid>   （端口走 QC_CDP_PORT，默认 9223）
const port = process.env.QC_CDP_PORT || '9223'
const base = 'http://127.0.0.1:' + port
const aavid = String(process.argv[2] || '').trim()
if (!/^\d+$/.test(aavid)) { console.log('用法: node reopen-tab.cjs <aavid>（数字账户ID）'); process.exit(2) }
(async () => {
  const list = await (await fetch(base + '/json/list')).json()
  const pages = list.filter((x) => x.type === 'page' && /qianchuan/.test(x.url))
  for (const p of pages) { await fetch(base + '/json/close/' + p.id); console.log('CLOSED ' + p.id) }
  const url = 'https://qianchuan.jinritemai.com/overall-prom?aavid=' + aavid + '&campaignType=1&uniTab=ad&uniVideoTab=1&overallPromViewTab=plan'
  const r = await fetch(base + '/json/new?' + encodeURIComponent(url), { method: 'PUT' })
  const j = await r.json().catch(() => ({}))
  console.log('NEW ' + JSON.stringify(j.id || j))
  await new Promise((s) => setTimeout(s, 9000))
  const after = await (await fetch(base + '/json/list')).json()
  console.log('TABS ' + after.filter((x) => x.type === 'page').map((x) => x.url.slice(0, 90)).join(' || '))
  process.exit(0)
})().catch((e) => { console.log('ERR ' + ((e && e.message) || e)); process.exit(3) })
