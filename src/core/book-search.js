export const resultLimit = 30

function bodyText(chapter) {
  if (!chapter?.html) return typeof chapter?.text === 'string' ? chapter.text : ''
  if (typeof chapter.html !== 'string') return ''
  // Keep EPUB markup inert. Read only text, never attributes or image data.
  const template = document.createElement('template')
  template.innerHTML = chapter.html
  const body = template.content
  for (const el of body.querySelectorAll('script,style,template')) el.remove()
  for (const el of body.querySelectorAll('p,h1,h2,h3,h4,h5,h6,br')) el.after(' ')
  return body.textContent
}

export async function findChapters(chapters, query, signal) {
  const term = query.trim().replace(/\s+/g, ' ')
  const hits = []
  if (!term) return { hits, truncated: false }
  const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
  let start = performance.now()
  for (const [index, chapter] of chapters.entries()) {
    if (performance.now() - start > 12) {
      await new Promise(resolve => setTimeout(resolve, 0))
      start = performance.now()
    }
    if (signal.aborted) return
    const text = bodyText(chapter).replace(/\s+/g, ' ')
    const match = literal.exec(text)
    if (!match) continue
    if (hits.length === resultLimit) return { hits, truncated: true }
    let from = Math.max(0, match.index - 30)
    let to = match.index + match[0].length + 42
    // Avoid cutting a supplementary character in half at either edge.
    if (/[\uDC00-\uDFFF]/.test(text.charAt(from))) from--
    if (/[\uDC00-\uDFFF]/.test(text.charAt(to))) to++
    const snippet = (from ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : '')
    hits.push({ index, title: chapter.title, snippet, offset: match.index, matched: match[0] })
  }
  return { hits, truncated: false }
}

// Search collapses whitespace. Translate the normalized interval back to
// UTF-16 offsets in the rendered text without guessing another occurrence.
export function matchRange(text, { offset, matched }) {
  if (text.replace(/\s+/g, ' ').slice(offset, offset + matched.length) !== matched) return null
  let start = offset
  let end = start + matched.length
  for (const space of text.matchAll(/\s+/g)) {
    if (space.index >= end) break
    const extra = space[0].length - 1
    if (space.index < start) start += extra
    end += extra
  }
  return { start, end }
}

export function markHit(root, hit) {
  // Mirror the separators used by bodyText, using only the safe reader DOM.
  const nodes = []
  let text = ''
  function collect(parent) {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        nodes.push({ node, offset: text.length })
        text += node.data
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        collect(node)
        if (node.matches('p,h1,h2,h3,h4,h5,h6,br')) text += ' '
      }
    }
  }
  collect(root)
  const range = matchRange(text, hit)
  if (!range) return null
  let first = null
  for (const { node, offset } of nodes) {
    const start = Math.max(0, range.start - offset)
    const end = Math.min(node.length, range.end - offset)
    if (start >= end) continue
    const part = document.createRange()
    part.setStart(node, start)
    part.setEnd(node, end)
    const mark = document.createElement('mark')
    part.surroundContents(mark)
    first ??= mark
  }
  return first
}
