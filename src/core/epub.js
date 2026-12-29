/**
 * Pocket Reader —— EPUB 解析器
 * 纯浏览器 ES module，零依赖。
 * 使用浏览器原生 DecompressionStream('deflate-raw') 解压 ZIP 中的 deflate 条目。
 */

const LOCAL_HEADER_SIG = 0x04034b50
const CENTRAL_HEADER_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50
const EOCD_MIN = 22
const MAX_ZIP_COMMENT = 0xffff + EOCD_MIN

const SKIP_TAGS = new Set([
  'script', 'style', 'head', 'noscript', 'svg', 'iframe', 'object', 'embed',
  'form', 'input', 'button', 'select', 'textarea', 'meta', 'link', 'title'
])
const BLOCK_TAGS = new Set([
  'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol', 'table', 'tr',
  'td', 'th', 'figure', 'figcaption', 'header', 'footer', 'main', 'aside',
  'center', 'address', 'pre'
])
const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif',
  xhtml: 'application/xhtml+xml', html: 'text/html', htm: 'text/html',
  css: 'text/css', ncx: 'application/x-dtbncx+xml', otf: 'font/otf', ttf: 'font/ttf'
}

/* ------------------------- 基础工具 ------------------------- */

function safeDecode(str) {
  try { return decodeURIComponent(str) } catch { return str }
}

function normalizeName(name) {
  return safeDecode(String(name || '').replace(/\\/g, '/').replace(/^\/+/, ''))
}

function dirname(path) {
  const i = String(path || '').lastIndexOf('/')
  return i < 0 ? '' : String(path).slice(0, i)
}

/** 将 href 按 OPF/章节所在目录解析为 ZIP 内的规范路径 */
function resolvePath(baseDir, href) {
  if (!href) return ''
  let p = String(href).split('#')[0].split('?')[0]
  p = safeDecode(p).replace(/\\/g, '/')
  if (/^[a-z][a-z0-9+.-]*:/i.test(p)) p = p.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  const combined = p.startsWith('/') ? p : (baseDir ? baseDir + '/' + p : p)
  const parts = []
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') { parts.pop(); continue }
    parts.push(seg)
  }
  return parts.join('/')
}

function guessMime(path) {
  const ext = (String(path).split('.').pop() || '').toLowerCase()
  return MIME[ext] || 'application/octet-stream'
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function decodeText(bytes) {
  const b = bytes || new Uint8Array(0)
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b)
  return new TextDecoder('utf-8').decode(b)
}

function parseXml(text, mime) {
  if (typeof DOMParser === 'undefined') {
    throw new Error('当前环境不支持 DOMParser，无法解析 EPUB。')
  }
  return new DOMParser().parseFromString(text, mime || 'application/xml')
}

/** DOMParser 出错时返回带 parsererror 节点的文档 */
function isParseError(doc) {
  try { return doc.getElementsByTagNameNS('*', 'parsererror').length > 0 } catch { return false }
}

function els(root, name) {
  if (!root) return []
  try { return Array.from(root.getElementsByTagNameNS('*', name)) } catch { return [] }
}

function el(root, name) {
  return els(root, name)[0] || null
}

function attr(node, name) {
  if (!node) return ''
  const direct = node.getAttribute && node.getAttribute(name)
  if (direct != null) return direct
  if (node.attributes) {
    for (const a of node.attributes) {
      if (a.localName === name || a.name === name) return a.value
    }
  }
  return ''
}

function firstHeadingText(doc) {
  for (const tag of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']) {
    const node = el(doc, tag)
    if (node && node.textContent && node.textContent.trim()) return node.textContent.trim()
  }
  const t = el(doc, 'title')
  return t && t.textContent ? t.textContent.trim() : ''
}

/* ------------------------- 最小 ZIP 读取 ------------------------- */

function readZipEntries(buffer) {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  if (bytes.length < EOCD_MIN) throw new Error('文件过小，不是有效的 EPUB/ZIP 文件。')

  let eocd = -1
  const from = Math.max(0, bytes.length - MAX_ZIP_COMMENT)
  for (let i = bytes.length - EOCD_MIN; i >= from; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      const commentLen = view.getUint16(i + 20, true)
      if (i + EOCD_MIN + commentLen <= bytes.length) { eocd = i; break }
    }
  }
  if (eocd < 0) throw new Error('不是有效的 EPUB/ZIP 文件：找不到 ZIP 结束目录（EOCD）。')

  const count = view.getUint16(eocd + 10, true)
  const cdOffset = view.getUint32(eocd + 16, true)
  if (count === 0xffff || cdOffset === 0xffffffff) {
    throw new Error('该 EPUB 使用了 ZIP64 格式，当前解析器不支持。')
  }
  if (cdOffset >= bytes.length) throw new Error('EPUB 的 ZIP 中央目录偏移无效。')

  const entries = new Map()
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CENTRAL_HEADER_SIG) break
    const method = view.getUint16(p + 10, true)
    const compSize = view.getUint32(p + 20, true)
    const uncompSize = view.getUint32(p + 24, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const localOffset = view.getUint32(p + 42, true)
    const name = normalizeName(new TextDecoder('utf-8').decode(bytes.subarray(p + 46, p + 46 + nameLen)))
    if (name) entries.set(name, { name, method, compSize, uncompSize, localOffset })
    p += 46 + nameLen + extraLen + commentLen
  }
  if (!entries.size) throw new Error('EPUB 的 ZIP 中央目录中没有可用条目。')
  return { view, bytes, entries }
}

function findEntry(ctx, path) {
  const target = normalizeName(path)
  if (!target) return null
  if (ctx.entries.has(target)) return ctx.entries.get(target)
  const lower = target.toLowerCase()
  for (const [key, value] of ctx.entries) {
    if (key.toLowerCase() === lower) return value
  }
  return null
}

function inflateError(detail) {
  return new Error(
    '当前浏览器不支持 DecompressionStream("deflate-raw")，无法解压 EPUB 中的压缩条目。' +
    '请使用最新版 Chrome / Edge / Firefox / Safari。' + (detail ? ' 详情：' + detail : '')
  )
}

async function inflateRaw(data) {
  if (typeof DecompressionStream === 'undefined') throw inflateError('')
  let ds
  try { ds = new DecompressionStream('deflate-raw') } catch (e) { throw inflateError(e && e.message) }
  try {
    const stream = new Blob([data]).stream().pipeThrough(ds)
    const reader = stream.getReader()
    const chunks = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.length) { chunks.push(value); total += value.length }
    }
    const out = new Uint8Array(total)
    let pos = 0
    for (const chunk of chunks) { out.set(chunk, pos); pos += chunk.length }
    return out
  } catch (e) {
    throw inflateError(e && e.message)
  }
}

async function readEntry(ctx, path) {
  const entry = findEntry(ctx, path)
  if (!entry) return null
  const { view, bytes } = ctx
  const off = entry.localOffset
  if (off < 0 || off + 30 > bytes.length || view.getUint32(off, true) !== LOCAL_HEADER_SIG) return null
  const nameLen = view.getUint16(off + 26, true)
  const extraLen = view.getUint16(off + 28, true)
  const start = off + 30 + nameLen + extraLen
  if (start + entry.compSize > bytes.length) return null
  const data = bytes.subarray(start, start + entry.compSize)
  if (entry.method === 0) return data.slice()
  if (entry.method === 8) return inflateRaw(data)
  throw new Error('不支持的 ZIP 压缩方法 (' + entry.method + ')：' + entry.name)
}

/* ------------------------- OPF / 目录 ------------------------- */

function parseOpf(text) {
  const doc = parseXml(text, 'application/xml')
  if (isParseError(doc)) throw new Error('OPF 文件不是合法的 XML。')

  const titleNode = el(doc, 'title')
  const authorNode = el(doc, 'creator')
  const manifest = new Map()
  for (const item of els(doc, 'item')) {
    const id = attr(item, 'id')
    if (!id) continue
    manifest.set(id, {
      id,
      href: safeDecode(attr(item, 'href')),
      mediaType: attr(item, 'media-type'),
      properties: attr(item, 'properties')
    })
  }

  const spine = []
  for (const ref of els(doc, 'itemref')) {
    const idref = attr(ref, 'idref')
    if (idref) spine.push(idref)
  }

  let coverId = ''
  for (const meta of els(doc, 'meta')) {
    if (attr(meta, 'name') === 'cover') coverId = attr(meta, 'content')
  }
  if (!coverId) {
    for (const item of manifest.values()) {
      if (/\bcover-image\b/.test(item.properties) || /cover/i.test(item.id)) { coverId = item.id; break }
    }
  }

  const navHrefs = []
  let ncxId = ''
  for (const item of manifest.values()) {
    if (/\bnav\b/.test(item.properties) || /nav\.xhtml$/i.test(item.href)) navHrefs.push(item.href)
    if (/dtbncx\+xml/i.test(item.mediaType) || /toc\.ncx$/i.test(item.href)) ncxId = ncxId || item.id
  }
  return {
    title: titleNode && titleNode.textContent ? titleNode.textContent.trim() : '',
    author: authorNode && authorNode.textContent ? authorNode.textContent.trim() : '',
    manifest, spine, coverId, navHrefs, ncxId
  }
}

async function buildToc(ctx, opfDir, opf) {
  const map = new Map()
  try {
    let ncxPath = ''
    const ncxItem = opf.manifest.get(opf.ncxId)
    if (ncxItem && ncxItem.href) ncxPath = resolvePath(opfDir, ncxItem.href)
    if (!ncxPath && findEntry(ctx, 'toc.ncx')) ncxPath = 'toc.ncx'
    if (ncxPath) {
      const bytes = await readEntry(ctx, ncxPath)
      if (bytes) {
        const doc = parseXml(decodeText(bytes), 'application/xml')
        const base = dirname(ncxPath)
        for (const point of els(doc, 'navPoint')) {
          const label = el(point, 'text')
          const content = el(point, 'content')
          const src = attr(content, 'src')
          if (!src) continue
          const path = resolvePath(base, src)
          const name = label && label.textContent ? label.textContent.trim() : ''
          if (path && name) map.set(path, name)
        }
      }
    }
  } catch { /* NCX 是可选部分 */ }

  if (!map.size) {
    for (const href of opf.navHrefs) {
      try {
        const navPath = resolvePath(opfDir, href)
        const bytes = await readEntry(ctx, navPath)
        if (!bytes) continue
        const text = decodeText(bytes)
        let doc = parseXml(text, 'application/xhtml+xml')
        if (isParseError(doc)) doc = parseXml(text, 'text/html')
        const base = dirname(navPath)
        for (const nav of els(doc, 'nav')) {
          for (const a of els(nav, 'a')) {
            const hrefValue = attr(a, 'href')
            if (!hrefValue) continue
            const path = resolvePath(base, hrefValue)
            const name = (a.textContent || '').trim()
            if (path && name) map.set(path, name)
          }
        }
      } catch { /* nav.xhtml 是可选部分 */ }
    }
  }
  return map
}

/* ------------------------- XHTML -> 可读 HTML ------------------------- */

// Store the bytes in the existing HTML/cover strings so IndexedDB and
// JSON backups survive the document that opened the EPUB.
async function readImage(ctx, path) {
  const type = ctx.imageTypes.get(path) || guessMime(path)
  if (!type.startsWith('image/')) return null
  const bytes = await readEntry(ctx, path)
  if (!bytes?.length) return null
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(new Blob([bytes], { type }))
  })
  const image = new Image()
  image.src = url
  try { await image.decode() } catch { return null }
  return url
}

async function prepareImages(ctx, doc, base) {
  const images = new Map()
  for (const img of els(doc, 'img')) {
    let raw = attr(img, 'src') || attr(img, 'href')
    if (!raw || /^(data:|blob:|https?:)/i.test(raw)) continue
    const path = resolvePath(base, raw)
    if (!path || images.has(path)) continue
    try {
      images.set(path, await readImage(ctx, path))
    } catch { /* 单张图片失败不影响章节 */ }
  }
  return images
}

function serializeNode(node, out, state) {
  if (node.nodeType === 3) {
    const text = node.nodeValue || ''
    if (!text.trim() && /[\r\n]/.test(text)) return
    out.push(escapeHtml(text))
    return
  }
  if (node.nodeType !== 1) return

  const tag = (node.localName || node.nodeName || '').toLowerCase()
  if (SKIP_TAGS.has(tag)) return
  if (tag === 'br') { out.push('<br>'); return }
  if (tag === 'img') {
    const raw = attr(node, 'src') || attr(node, 'href')
    const url = raw && state.images.get(resolvePath(state.base, raw))
    if (url) out.push('<img src="' + escapeAttr(url) + '" alt="' + escapeAttr(attr(node, 'alt')) + '">')
    return
  }
  if (/^h[1-6]$/.test(tag) || tag === 'p') {
    const inner = childrenToHtml(node, state)
    if (inner.trim()) out.push('<' + tag + '>' + inner + '</' + tag + '>')
    return
  }
  const inner = childrenToHtml(node, state)
  if (!inner.trim()) return
  if (BLOCK_TAGS.has(tag) && !/<(?:p|h[1-6])\b/.test(inner)) {
    out.push('<p>' + inner.replace(/\n/g, '<br>') + '</p>')
  } else {
    out.push(inner)
  }
}

function childrenToHtml(node, state) {
  const out = []
  for (const child of Array.from(node.childNodes || [])) serializeNode(child, out, state)
  return out.join('')
}

async function renderChapter(ctx, doc, path) {
  const base = dirname(path)
  const images = await prepareImages(ctx, doc, base)
  const state = { images, base }
  const body = el(doc, 'body') || doc.documentElement
  const out = []
  for (const child of Array.from(body.childNodes || [])) serializeNode(child, out, state)
  return out.join('')
}

/* ------------------------- 主入口 ------------------------- */

export async function parseEpub(file) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new TypeError('parseEpub 需要一个 File 或 Blob 对象。')
  }
  const buffer = await file.arrayBuffer()
  const ctx = readZipEntries(buffer)

  let opfPath = ''
  try {
    const bytes = await readEntry(ctx, 'META-INF/container.xml')
    if (bytes) {
      const doc = parseXml(decodeText(bytes), 'application/xml')
      const rootfile = el(doc, 'rootfile')
      opfPath = normalizeName(attr(rootfile, 'full-path'))
    }
  } catch { /* container.xml 是可选部分 */ }

  if (!opfPath) {
    for (const candidate of ['content.opf', 'OEBPS/content.opf', 'OPS/content.opf', 'EPUB/content.opf']) {
      if (findEntry(ctx, candidate)) { opfPath = candidate; break }
    }
  }
  if (!opfPath) {
    for (const name of ctx.entries.keys()) {
      if (/\.opf$/i.test(name)) { opfPath = name; break }
    }
  }
  if (!opfPath) throw new Error('找不到 OPF 文件：META-INF/container.xml 缺失或无效，且 ZIP 中无 .opf 文件。')

  const opfBytes = await readEntry(ctx, opfPath)
  if (!opfBytes) throw new Error('无法读取 OPF 文件：' + opfPath)
  const opf = parseOpf(decodeText(opfBytes))
  const opfDir = dirname(normalizeName(opfPath))
  ctx.imageTypes = new Map()
  for (const item of opf.manifest.values()) {
    const type = item.mediaType.toLowerCase()
    if (/^image\/[a-z0-9.+-]+$/.test(type)) {
      ctx.imageTypes.set(resolvePath(opfDir, item.href), type)
    }
  }
  const tocMap = await buildToc(ctx, opfDir, opf)

  const chapters = []
  const usedIds = new Set()
  const addChapter = async (item) => {
    if (!item) return false
    const path = resolvePath(opfDir, item.href)
    if (!path) return false
    let bytes
    try { bytes = await readEntry(ctx, path) } catch { return false }
    if (!bytes) return false
    let doc
    try {
      const text = decodeText(bytes)
      doc = parseXml(text, 'application/xhtml+xml')
      if (isParseError(doc)) doc = parseXml(text, 'text/html')
      if (isParseError(doc)) return false
    } catch { return false }

    let html = ''
    try { html = await renderChapter(ctx, doc, path) } catch { html = '' }
    let id = item.id || 'chapter-' + (chapters.length + 1)
    if (usedIds.has(id)) id = id + '-' + (chapters.length + 1)
    usedIds.add(id)
    const title = tocMap.get(path) || firstHeadingText(doc) || item.id || '第 ' + (chapters.length + 1) + ' 章'
    chapters.push({ id, title, html })
    return true
  }

  const spineIds = opf.spine.length
    ? opf.spine
    : Array.from(opf.manifest.keys()).filter(id => /html/i.test(opf.manifest.get(id).mediaType) || /\.(xhtml|html|htm)$/i.test(opf.manifest.get(id).href))

  for (const idref of spineIds) {
    const item = opf.manifest.get(idref)
    if (!item) continue
    if (item.mediaType && !/html/i.test(item.mediaType) && !/\.(xhtml|html|htm)$/i.test(item.href)) continue
    await addChapter(item)
  }
  if (!chapters.length) {
    for (const item of opf.manifest.values()) {
      if (!/html/i.test(item.mediaType) && !/\.(xhtml|html|htm)$/i.test(item.href)) continue
      await addChapter(item)
    }
  }

  let cover = null
  try {
    const coverItem = opf.manifest.get(opf.coverId)
    let coverPath = coverItem ? resolvePath(opfDir, coverItem.href) : ''
    if (!coverPath) {
      for (const name of ['cover.jpg', 'cover.png', 'cover.jpeg', 'Images/cover.jpg', 'OEBPS/cover.jpg']) {
        if (findEntry(ctx, name)) { coverPath = name; break }
      }
    }
    if (coverPath) {
      cover = await readImage(ctx, coverPath)
    }
    if (!cover) {
      for (const chapter of chapters) {
        const m = (chapter.html || '').match(/<img src="(data:image\/[^"]+)"/)
        if (m) { cover = m[1]; break }
      }
    }
  } catch { /* 封面是可选部分 */ }

  const fallbackTitle = String(file.name || '').replace(/\.epub$/i, '').trim()
  return {
    title: opf.title || fallbackTitle || '未命名',
    author: opf.author || '',
    chapters,
    cover
  }
}

export default parseEpub
