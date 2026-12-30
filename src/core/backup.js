import { validateSource } from './source-engine.js'

function index(items, name) {
  if (!Array.isArray(items)) throw new Error(name + '列表缺失或格式错误')
  const map = new Map()
  for (const item of items) {
    if (typeof item?.id !== 'string' || !item.id.trim() || map.has(item.id)) {
      throw new Error(name + ' ID 缺失或重复')
    }
    map.set(item.id, item)
  }
  return map
}

function validChapter(book, i) {
  return book && Number.isInteger(i) && i >= 0 && i < book.chapters.length
}

export function localImage(url) {
  if (typeof url !== 'string') return false
  if (url.startsWith('blob:')) return true // Legacy EPUB backups
  return /^data:image\/[a-z0-9.+-]+;base64,[a-zA-Z0-9+/]+={0,2}$/.test(url) &&
    (url.length - url.indexOf(',') - 1) % 4 === 0
}

// Parse in an inert template. Never attach the source nodes or reparse
// serialized HTML. Old shelves may predate backup validation.
function parseChapter(html, output) {
  if (typeof html !== 'string') return false
  const template = document.createElement('template')
  template.innerHTML = html
  let valid = true
  function visit(parent, target) {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        target?.append(node.data)
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const tag = node.localName
      const image = tag === 'img'
      if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
          (!image && !/^(p|br|h[1-6])$/.test(tag))) {
        valid = false
        if (target && !['script', 'style', 'template'].includes(tag)) visit(node, target)
        continue
      }
      if (node.getAttributeNames().some(a => !image || !['src', 'alt'].includes(a))) valid = false
      if (image && !localImage(node.getAttribute('src'))) {
        valid = false
        continue
      }
      const clean = target && document.createElement(tag)
      if (image && clean) {
        clean.src = node.getAttribute('src')
        clean.alt = node.getAttribute('alt') || ''
      }
      visit(node, clean)
      target?.append(clean)
    }
  }
  visit(template.content, output)
  return valid
}

export function renderChapterBody(el, chapter) {
  const fragment = document.createDocumentFragment()
  if (typeof chapter.html === 'string' && chapter.html) {
    parseChapter(chapter.html, fragment)
  } else if (typeof chapter.text === 'string') {
    for (const text of chapter.text.split(/\n\s*\n/)) {
      const p = document.createElement('p')
      p.textContent = text
      fragment.append(p)
    }
  }
  el.replaceChildren(fragment)
}

// Match the five reader controls. Never copy other settings into a backup.
export function pickReaderStyle(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { fontSize, lineHeight, width, theme, paginate } = value
  if (!Number.isInteger(fontSize) || fontSize < 14 || fontSize > 28 ||
      !Number.isFinite(lineHeight) || lineHeight < 1.4 || lineHeight > 2.2 ||
      !Number.isInteger(lineHeight * 10) ||
      !Number.isInteger(width) || width < 30 || width > 72 ||
      !['paper', 'sepia', 'dark'].includes(theme) || typeof paginate !== 'boolean') return
  return { fontSize, lineHeight, width, theme, paginate }
}

export function validateBackup(data) {
  if (!data || typeof data !== 'object' || ('version' in data && data.version !== 1)) {
    throw new Error('不支持的备份格式或版本')
  }
  const books = index(data.books, '书籍')
  index(data.sources, '书源')
  const bookmarks = !('version' in data || 'bookmarks' in data) ? [] : data.bookmarks
  index(bookmarks, '书签')
  for (const b of books.values()) {
    if (typeof b.title !== 'string' || !Array.isArray(b.chapters) ||
        !validChapter(b, b.chapterIndex) || !Number.isFinite(b.progress) ||
        b.progress < 0 || b.progress > 100 ||
        (b.cover != null && !localImage(b.cover)) ||
        !b.chapters.every(c => typeof c?.title === 'string' &&
          ('html' in c ? parseChapter(c.html) && (c.text == null || typeof c.text === 'string') : typeof c.text === 'string'))) {
      throw new Error('书籍内容或阅读进度无效')
    }
  }
  for (const source of data.sources) {
    if (!validateSource(source).ok) throw new Error('书源规则无效')
  }
  for (const mark of bookmarks) {
    if (!validChapter(books.get(mark.bookId), mark.chapterIndex) || typeof mark.label !== 'string') {
      throw new Error('书签对应的书籍或章节无效')
    }
  }
  const readerStyle = pickReaderStyle(data.readerStyle)
  if ('readerStyle' in data && (!readerStyle || Object.keys(data.readerStyle).length !== Object.keys(readerStyle).length)) {
    throw new Error('阅读偏好无效，请检查字号、行距、宽度、主题和分页设置')
  }
  return { books: data.books, sources: data.sources, bookmarks, readerStyle }
}
