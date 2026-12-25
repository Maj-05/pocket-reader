/**
 * Pocket Reader —— TXT 小说解析器
 * 纯浏览器 ES module，零依赖。
 */

const PARAGRAPH_SIZE = 3000

/** 常见网文章节标题行 */
const CHAPTER_PATTERNS = [
  /^\s*第[零一二三四五六七八九十百千万〇两\d]+[章节回卷部篇集](?:\s|$|[：:、.．])/,
  /^\s*Chapter\s*\d+(?:\b|[.：:\s])/i,
  /^\s*(?:楔子|序章|序言|前言|引子|番外(?:篇)?|后记|尾声|终章|结局)(?:\s|$|[：:、.．])/
]

function isChapterLine(line) {
  return CHAPTER_PATTERNS.some(re => re.test(line))
}

async function decodeFile(file) {
  const buffer = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch { /* 继续尝试其他编码 */ }
  try {
    const decoded = new TextDecoder('gb18030').decode(buffer)
    if (decoded && decoded.indexOf('\ufffd') < 0) return decoded
  } catch { /* 继续尝试其他编码 */ }
  return new TextDecoder('utf-8').decode(buffer)
}

export async function parseTxt(file) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new TypeError('parseTxt 需要一个 File 或 Blob 对象。')
  }
  const text = await decodeFile(file)
  const normalized = text.replace(/\r\n?/g, '\n')
  const title = String(file.name || '')
    .replace(/\.[^./\\]+$/, '')
    .replace(/\//g, '')
    .trim() || '未命名'

  const lines = normalized.split('\n')
  const headings = []
  for (let i = 0; i < lines.length; i++) {
    if (isChapterLine(lines[i])) headings.push({ index: i, title: lines[i].trim() })
  }

  const chapters = []
  const add = (name, content) => {
    chapters.push({ id: 'chapter-' + (chapters.length + 1), title: name, text: content })
  }

  if (headings.length) {
    if (headings[0].index > 0) {
      const preamble = lines.slice(0, headings[0].index).join('\n').trim()
      if (preamble) add('楔子', preamble)
    }
    for (let i = 0; i < headings.length; i++) {
      const start = headings[i].index + 1
      const end = i + 1 < headings.length ? headings[i + 1].index : lines.length
      add(headings[i].title, lines.slice(start, end).join('\n').trim())
    }
  } else {
    for (let i = 0; i < normalized.length;) {
      let end = Math.min(i + PARAGRAPH_SIZE, normalized.length)
      // 如果下一段会以低代理项开头，将整个字符留到下一段。
      if (/[\uDC00-\uDFFF]/.test(normalized.charAt(end))) end--
      add('第 ' + (chapters.length + 1) + ' 段', normalized.slice(i, end))
      i = end
    }
    if (!chapters.length) add('第 1 段', '')
  }

  return { title, author: '', chapters }
}

export default parseTxt
