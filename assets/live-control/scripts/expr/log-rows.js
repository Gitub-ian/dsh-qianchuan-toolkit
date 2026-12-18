// 纯读：不点击、不等待，只把当前 DOM 里的「日志」表格读出来（配合 log-tab-click.js 两段式使用）。
// 2026-12-18 修复：乘方详情页在切到「日志」页签之前先有一张计划数据表（时间/投放类型/消耗/ROI…），
// 旧版抓任意 tbody 会把这 10 行数据当日志读走，导致永远 no-control-log-row。
// 现在必须按表头定位「操作时间 + 操作类型 + 操作内容」那张表，hasOp 为 false 表示当前还没到日志表。
(() => {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const isTime = (s) => /^\d{4}-\d{1,2}-\d{1,2}\s+\d{1,2}:\d{1,2}/.test(String(s || "").trim());
  const heads = [...document.querySelectorAll("th")].map((x) => clean(x.innerText));
  const hasOp = heads.includes("操作时间") && heads.includes("操作内容");
  let rows = [];
  if (hasOp) {
    const trs = [...document.querySelectorAll("tbody tr")].filter((t) => {
      const td = [...t.querySelectorAll("td")];
      return td.length >= 4 && isTime(clean(td[0].innerText));
    });
    rows = trs.slice(0, 8).map((t) => {
      const td = [...t.querySelectorAll("td")].map((x) => clean(x.innerText));
      return { time: td[0], type: td[1], content: td[2], operator: td[3] || "" };
    });
  }
  return JSON.stringify({ url: location.href.slice(0, 120), hasOp, rows });
})()