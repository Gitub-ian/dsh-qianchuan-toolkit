/**
 * xlsx.mjs — 零依赖的 xlsx 读写（Node 18+，只用 node:zlib / node:fs）。
 *
 * 读：readXlsx(path) -> [{ name, rows: string[][] }]，单元格一律转字符串（数字保留原样文本）。
 * 写：writeXlsx(path, sheets, opts) — 支持表头样式、列宽、冻结首行、自动筛选、单元格底色。
 *
 * 只处理 xlsx 常见子集：sharedStrings / inlineStr / 数值 / 布尔；公式取缓存值。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

/* ---------------------------------------------------------------- zip 读 */

function findEocd(buf) {
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i
  }
  throw new Error('不是有效的 zip/xlsx（找不到 EOCD）')
}

function zipEntries(buf) {
  const eocd = findEocd(buf)
  const count = buf.readUInt16LE(eocd + 10)
  let off = buf.readUInt32LE(eocd + 16)
  const map = new Map()
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('central directory 损坏')
    const method = buf.readUInt16LE(off + 10)
    const csize = buf.readUInt32LE(off + 20)
    const nameLen = buf.readUInt16LE(off + 28)
    const extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32)
    const lho = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen)
    map.set(name, { method, csize, lho })
    off += 46 + nameLen + extraLen + commentLen
  }
  return map
}

function readEntry(buf, entry) {
  const lho = entry.lho
  if (buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('local header 损坏')
  const nameLen = buf.readUInt16LE(lho + 26)
  const extraLen = buf.readUInt16LE(lho + 28)
  const start = lho + 30 + nameLen + extraLen
  const raw = buf.subarray(start, start + entry.csize)
  return entry.method === 0 ? raw : inflateRawSync(raw)
}

/* -------------------------------------------------------- 迷你 XML 解析 */

function xmlText(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** 取所有 <tag ...>...</tag> 的内部 XML 片段（非贪婪，够用）。 */
function blocks(xml, tag) {
  const out = []
  const re = new RegExp('<' + tag + '(?:\\s[^>]*)?/>|<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'g')
  let m
  while ((m = re.exec(xml))) out.push(m[1] == null ? '' : m[1])
  return out
}

/** 取所有 <tag ...> 开标签的属性串（含自闭合），不做嵌套匹配。 */
function heads(xml, tag) {
  const out = []
  const re = new RegExp('<' + tag + '(\\s[^>]*)?/?>', 'g')
  let m
  while ((m = re.exec(xml))) out.push(m[0])
  return out
}

function attrs(s) {
  const out = {}
  const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g
  let m
  while ((m = re.exec(s))) out[m[1]] = xmlText(m[2])
  return out
}

function colToIdx(ref) {
  const letters = String(ref || '').replace(/[^A-Z]/g, '')
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/* ------------------------------------------------------------- 读 xlsx */

export function readXlsx(path) {
  const buf = readFileSync(path)
  const entries = zipEntries(buf)
  const get = (name) => {
    const e = entries.get(name)
    return e ? readEntry(buf, e).toString('utf8') : null
  }
  const shared = []
  const ssXml = get('xl/sharedStrings.xml')
  if (ssXml) {
    for (const si of blocks(ssXml, 'si')) {
      const ts = blocks(si, 't').map(xmlText)
      shared.push(ts.length > 1 ? ts.join('') : (ts[0] || ''))
    }
  }
  const wb = get('xl/workbook.xml') || ''
  const relXml = get('xl/_rels/workbook.xml.rels') || ''
  const rels = {}
  for (const r of heads(relXml, 'Relationship')) {
    const a = attrs(r)
    rels[a.Id] = a.Target
  }
  const sheets = []
  for (const s of heads(wb, 'sheet')) {
    const a = attrs(s)
    let target = rels[a['r:id']] || ''
    if (target.startsWith('/')) target = target.slice(1)
    else target = 'xl/' + target.replace(/^\.\//, '')
    const xml = get(target)
    if (!xml) continue
    const rows = []
    for (const rowXml of blocks(xml, 'row')) {
      const cells = []
      for (const m of rowXml.matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const open = m[0].slice(0, m[0].indexOf('>') + 1)
        const inner = m[2] || ''
        const a2 = attrs(open)
        const idx = colToIdx(a2.r)
        const t = a2.t
        let val = ''
        if (t === 'inlineStr') {
          val = blocks(inner, 't').map(xmlText).join('')
        } else if (t === 's') {
          const v = blocks(inner, 'v')[0]
          val = v == null ? '' : (shared[Number(v)] || '')
        } else {
          const v = blocks(inner, 'v')[0]
          val = v == null ? '' : xmlText(v)
        }
        cells[idx] = val
      }
      rows.push(Array.from(cells, (x) => (x == null ? '' : x)))
    }
    // 去掉整行空行
    sheets.push({ name: a.name || ('Sheet' + (sheets.length + 1)), rows: rows.filter((r) => r.some((x) => String(x).trim() !== '')) })
  }
  return sheets
}

/* ------------------------------------------------------------- 写 xlsx */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zipStore(files) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, content] of files) {
    const data = Buffer.from(content, 'utf8')
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6) // UTF-8 名字
    lh.writeUInt16LE(0, 8) // store
    lh.writeUInt16LE(0, 10)
    lh.writeUInt16LE(0, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(data.length, 18)
    lh.writeUInt32LE(data.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28)
    locals.push(lh, nameBuf, data)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt16LE(0, 10)
    ch.writeUInt16LE(0, 12)
    ch.writeUInt16LE(0, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(data.length, 20)
    ch.writeUInt32LE(data.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt32LE(offset, 42)
    centrals.push(ch, nameBuf)
    offset += 30 + nameBuf.length + data.length
  }
  const centralBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([Buffer.concat(locals), centralBuf, eocd])
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
}

function colName(i) {
  let s = ''
  i += 1
  while (i > 0) {
    const r = (i - 1) % 26
    s = String.fromCharCode(65 + r) + s
    i = Math.floor((i - 1) / 26)
  }
  return s
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF4F81BD"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2EFDA"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFCE4E4"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="4" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

/**
 * writeXlsx(path, sheets, opts)
 * sheets: [{ name, rows: string[][], widths?: number[], freeze?: boolean, filter?: boolean,
 *            header?: boolean, cellStyles?: { [rowIndex]: { [colIndex]: 'green'|'red' } } }]
 */
export function writeXlsx(path, sheets, opts = {}) {
  const files = []
  files.push(['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`])
  files.push(['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`])
  files.push(['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name).slice(0, 31)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`])
  files.push(['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`])
  files.push(['xl/styles.xml', STYLES])

  sheets.forEach((s, si) => {
    const rows = s.rows || []
    const widths = s.widths || []
    const styleMap = s.cellStyles || {}
    const colsXml = widths.length
      ? '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>'
      : ''
    const sheetView = s.freeze ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : ''
    const body = rows
      .map((r, ri) => {
        const cells = r
          .map((v, ci) => {
            const ref = colName(ci) + (ri + 1)
            const style = ri === 0 && s.header ? 1 : (styleMap[ri] && styleMap[ri][ci]) === 'green' ? 2 : (styleMap[ri] && styleMap[ri][ci]) === 'red' ? 3 : 0
            const sAttr = style ? ` s="${style}"` : ''
            if (v === '' || v == null) return style ? `<c r="${ref}"${sAttr}/>` : ''
            const num = typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v))
            if (num && !/^0\d/.test(String(v))) return `<c r="${ref}"${sAttr}><v>${esc(v)}</v></c>`
            return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
          })
          .join('')
        return `<row r="${ri + 1}">${cells}</row>`
      })
      .join('')
    const lastCol = colName(Math.max(0, Math.max(...rows.map((r) => r.length)) - 1))
    const filter = s.filter && rows.length ? `<autoFilter ref="A1:${lastCol}${rows.length}"/>` : ''
    files.push(['xl/worksheets/sheet' + (si + 1) + '.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheetView}${colsXml}<sheetData>${body}</sheetData>${filter}</worksheet>`])
  })
  writeFileSync(path, zipStore(files))
  return path
}