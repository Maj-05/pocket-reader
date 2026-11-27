/**
 * Pocket Reader —— OPDS 目录解析（纯浏览器 ES module，零依赖）。
 *
 * 边界声明：OPDS 常用于合法公共图书馆/开放出版物目录。本文件只做通用
 * 解析，不内置、不索引、不推荐任何 OPDS 服务或内容源；URL 由用户提供。
 *
 * 支持 OPDS 1.x / 2.0 的 Atom XML，使用 DOMParser('application/xml') 解析。
 */

const NS = 'http://www.w3.org/2005/Atom'
const ACQUISITION_TYPES = [
  'application/epub+zip',
  'application/epub+zip;profile=opf2.0',
  'application/octet-stream'
]

function tag(el, name) {
  if (!el || typeof el.getElementsByTagName !== 'function') return []
  const direct = []
  for (const child of Array.from(el.children || [])) {
    if (child.localName === name && (child.namespaceURI === NS || !child.namespaceURI)) {
      direct.push(child)
    }
  }
  return direct
}

function text(el) {
  return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : ''
}

function firstText(el, name) {
  const nodes = tag(el, name)
  return nodes.length ? text(nodes[0]) : ''
}

function absolute(href, base) {
  if (!href) return ''
  if (!base) return href
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return href
  try { return new URL(href, base).href } catch (e) { return href }
}

function linksOf(entry, base) {
  const out = { acquisition: null, thumbnail: null, alternate: null }
  const links = tag(entry, 'link')
  for (const link of links) {
    const href = absolute(link.getAttribute('href') || '', base)
    if (!href) continue
    const rel = (link.getAttribute('rel') || '').trim()
    const type = (link.getAttribute('type') || '').trim()
    if (!out.acquisition && ACQUISITION_TYPES.includes(type) &&
        (rel === 'http://opds-spec.org/acquisition' || rel.includes('acquisition'))) {
      out.acquisition = href
    }
    if (!out.thumbnail && (rel === 'http://opds-spec.org/image/thumbnail' ||
        rel.includes('thumbnail') || rel === 'preview')) {
      out.thumbnail = href
    }
    if (!out.alternate && (rel === 'alternate' || rel === '')) {
      out.alternate = href
    }
  }
  // 兜底：无类型标注的获取链接
  if (!out.acquisition) {
    for (const link of links) {
      const href = absolute(link.getAttribute('href') || '', base)
      const rel = link.getAttribute('rel') || ''
      if (href && rel.includes('acquisition')) { out.acquisition = href; break }
    }
  }
  return out
}

function parseFeed(xmlText, base) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml')
  const parseError = doc.querySelector('parsererror')
  if (parseError) throw new Error('OPDS XML 解析失败')

  const root = doc.documentElement
  if (!root) throw new Error('OPDS 文档为空')
  const feed = root.localName === 'feed' ? root : tag(root, 'feed')[0] || root

  const title = firstText(feed, 'title')
  const entries = []
  for (const entry of tag(feed, 'entry')) {
    const id = firstText(entry, 'id')
    const entryTitle = firstText(entry, 'title')
    const authorNode = tag(entry, 'author')[0]
    const author = authorNode ? (firstText(authorNode, 'name') || text(authorNode)) : ''
    const summary = firstText(entry, 'summary') || firstText(entry, 'content')
    entries.push({ id, title: entryTitle, author, summary, links: linksOf(entry, base) })
  }

  let next = null
  for (const link of tag(feed, 'link')) {
    const rel = (link.getAttribute('rel') || '').trim()
    if (rel === 'next' || rel.endsWith('/next') || rel === 'http://opds-spec.org/facet') {
      const href = absolute(link.getAttribute('href') || '', base)
      if (href) { next = href; break }
    }
  }

  return { title, entries, next }
}

/** 抓 OPDS 1.x/2.0 Atom XML，返回 {title, entries, next} */
export async function parseOpds(url, fetchImpl = fetch) {
  const res = await fetchImpl(url)
  if (!res || !res.ok) {
    throw new Error('OPDS 请求失败: ' + (res ? res.status : '无响应') + ' @ ' + url)
  }
  const xml = await res.text()
  return parseFeed(xml, url)
}

/** 若有 application/epub+zip 获取链接则 fetch 成 Blob 返回，否则返回 null。 */
export async function fetchOpdsEntry(entry, fetchImpl = fetch) {
  const href = entry && entry.links && entry.links.acquisition
  if (!href) return null
  const res = await fetchImpl(href)
  if (!res || !res.ok) {
    throw new Error('EPUB 下载失败: ' + (res ? res.status : '无响应') + ' @ ' + href)
  }
  return await res.blob()
}
