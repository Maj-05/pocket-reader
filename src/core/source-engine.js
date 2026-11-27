/**
 * Pocket Reader —— 通用规则解析引擎（纯浏览器 ES module，零依赖）。
 *
 * 边界声明：本文件仅供用户自行添加合法来源使用，工具本身不内置、不索引、
 * 不推荐任何书源或网站。所有书源规则必须由用户提供，代码不含任何站点配置。
 *
 * 选择器规则语法（rule）：
 *   'css'                    -> 取第一个匹配元素的文本内容
 *   'css:attr(href)'         -> 取第一个匹配元素的指定属性（URL 类属性会按页面地址补全）
 *   'css|regex:xxx'          -> 对结果做正则后处理（有捕获组时取第一个捕获组，否则取整个匹配）
 *   'css:attr(src)|regex:x'  -> 组合使用
 *   ''（空规则）              -> 取 root 自身的文本内容
 *
 * 网络请求：全部串行、单请求，不设置/伪造 User-Agent（浏览器禁止修改该请求头）。
 */

/* ---------- 规则字符串解析 ---------- */

function makeRegex(spec) {
  const s = String(spec)
  if (s.length > 1 && s[0] === '/') {
    const last = s.lastIndexOf('/')
    if (last > 0) return new RegExp(s.slice(1, last), s.slice(last + 1))
  }
  return new RegExp(s)
}

function parseRule(rule) {
  const out = { css: '', attr: null, regex: null, regexSpec: null, error: null }
  let value = String(rule == null ? '' : rule)

  const ri = value.indexOf('|regex:')
  if (ri !== -1) {
    out.regexSpec = value.slice(ri + '|regex:'.length)
    value = value.slice(0, ri)
    try {
      out.regex = makeRegex(out.regexSpec)
    } catch (e) {
      out.error = '非法正则: ' + out.regexSpec
    }
  }

  const am = value.match(/:attr\(\s*([^)]*?)\s*\)\s*$/)
  if (am) {
    out.attr = am[1]
    value = value.slice(0, am.index)
  }

  out.css = value.trim()
  return out
}

function textOf(el) {
  if (!el) return ''
  return String(el.textContent || '').replace(/\s+/g, ' ').trim()
}

function isUrlAttr(name) {
  return /^(href|src|action|poster)$/i.test(name) || /^data-[^=]*(src|url|href|link)$/i.test(name)
}

function resolveUrl(value, baseUrl) {
  if (!value || !baseUrl) return value
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return value
  try { return new URL(value, baseUrl).href } catch (e) { return value }
}

function applyRegex(value, re) {
  const m = re.exec(value)
  if (!m) return value
  if (m.length > 1) {
    for (let i = 1; i < m.length; i++) {
      if (m[i] !== undefined) return m[i]
    }
  }
  return m[0]
}

/**
 * 在 root 上执行一条用户规则，返回字符串。
 * - 空规则返回 root 自身文本；
 * - CSS 未命中返回空字符串；
 * - URL 类属性按 baseUrl 补全；|regex: 作为最后一步后处理。
 */
export function applySelector(root, rule, baseUrl) {
  if (!rule || !String(rule).trim()) return textOf(root)

  const p = parseRule(rule)
  if (p.error) return ''

  let value = ''
  if (p.css) {
    const el = root && typeof root.querySelector === 'function' ? root.querySelector(p.css) : null
    if (!el) return ''
    value = p.attr ? String(el.getAttribute(p.attr) || '') : textOf(el)
  } else if (p.attr && root && typeof root.getAttribute === 'function') {
    value = String(root.getAttribute(p.attr) || '')
  } else {
    value = textOf(root)
  }
  value = value.trim()

  if (p.attr && isUrlAttr(p.attr)) value = resolveUrl(value, baseUrl)
  if (p.regex) value = applyRegex(value, p.regex)
  return value
}

/* ---------- 书源结构校验 ---------- */

function isValidCss(selector) {
  if (typeof selector !== 'string' || !selector.trim()) return false
  if (typeof DOMParser === 'undefined') return true // 非浏览器环境跳过，交由运行时处理
  try {
    const doc = new DOMParser().parseFromString('<!doctype html><html><body></body></html>', 'text/html')
    doc.querySelector(selector)
    return true
  } catch (e) {
    return false
  }
}

/**
 * 校验用户填写的书源 JSON 结构。
 * @returns {{ok: boolean, errors: string[]}}
 *
 * 约定字段：
 *   id, name                          唯一标识、显示名称
 *   searchUrl                         搜索 URL 模板，必须含 {key}
 *   searchList                        搜索结果列表项 CSS 选择器
 *   searchTitle / searchLink          标题 / 链接规则（searchCover 可选）
 *   catalogList / catalogLink         目录页列表项 / 章节链接规则
 *   chapterContent                    正文 CSS 选择器（chapterTitle 可选）
 *   catalogTitle                      可选，目录标题规则
 */
export function validateSource(source) {
  const errors = []
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return { ok: false, errors: ['书源规则必须是一个 JSON 对象'] }
  }

  const nonEmpty = v => typeof v === 'string' && v.trim().length > 0

  if (!nonEmpty(source.id)) errors.push('id（唯一标识）必须是非空字符串')
  if (!nonEmpty(source.name)) errors.push('name（名称）必须是非空字符串')

  if (!nonEmpty(source.searchUrl)) {
    errors.push('searchUrl（搜索URL模板）必须是非空字符串')
  } else if (!source.searchUrl.includes('{key}')) {
    errors.push('searchUrl（搜索URL模板）必须包含 {key} 占位符')
  }

  const cssFields = ['searchList', 'catalogList', 'chapterContent']
  for (const field of cssFields) {
    if (!nonEmpty(source[field])) {
      errors.push(field + ' 必须是非空 CSS 选择器')
    } else if (!isValidCss(source[field])) {
      errors.push(field + ' 不是合法的 CSS 选择器: ' + source[field])
    }
  }

  for (const field of ['searchTitle', 'searchLink', 'catalogLink']) {
    if (!nonEmpty(source[field])) errors.push(field + ' 必须是非空字符串规则')
  }

  const ruleFields = ['searchTitle', 'searchLink', 'searchCover', 'catalogTitle', 'catalogLink', 'chapterTitle']
  for (const field of ruleFields) {
    const val = source[field]
    if (val === undefined || val === null || val === '') continue
    if (typeof val !== 'string') {
      errors.push(field + ' 必须是字符串规则')
      continue
    }
    const p = parseRule(val)
    if (p.error) errors.push(field + ': ' + p.error)
    if (p.css && !isValidCss(p.css)) errors.push(field + ' 含非法 CSS 选择器: ' + p.css)
    if (p.attr && !/^[A-Za-z_:][-\w:.]*$/.test(p.attr)) {
      errors.push(field + ' 的属性名不合法: ' + p.attr)
    }
  }

  return { ok: errors.length === 0, errors }
}

/* ---------- 抓取与解析 ---------- */

/** 串行单请求；不设置/伪造 User-Agent。 */
async function fetchHtml(url, fetchImpl) {
  if (typeof url !== 'string' || !url) throw new Error('URL 为空')
  const res = await fetchImpl(url)
  if (!res || !res.ok) {
    throw new Error('请求失败: ' + (res ? res.status : '无响应') + ' @ ' + url)
  }
  const html = await res.text()
  return new DOMParser().parseFromString(html, 'text/html')
}

function buildSearchUrl(template, key) {
  return String(template).split('{key}').join(encodeURIComponent(key))
}

/** 搜索：返回 [{title, url, cover}] */
export async function search(source, key, fetchImpl = fetch) {
  const url = buildSearchUrl(source.searchUrl, key == null ? '' : key)
  const doc = await fetchHtml(url, fetchImpl)
  const items = Array.from(doc.querySelectorAll(source.searchList))
  const results = []
  for (const item of items) {
    const title = applySelector(item, source.searchTitle, url)
    const link = applySelector(item, source.searchLink, url)
    if (!link) continue
    const cover = source.searchCover ? applySelector(item, source.searchCover, url) : ''
    results.push({ title, url: link, cover })
  }
  return results
}

/** 目录：返回 [{index, title, url}] */
export async function getCatalog(source, bookUrl, fetchImpl = fetch) {
  const doc = await fetchHtml(bookUrl, fetchImpl)
  const items = Array.from(doc.querySelectorAll(source.catalogList))
  const results = []
  for (const item of items) {
    const url = applySelector(item, source.catalogLink, bookUrl)
    if (!url) continue
    const title = applySelector(item, source.catalogTitle, bookUrl) || textOf(item)
    results.push({ index: results.length + 1, title, url })
  }
  return results
}

/** 正文：返回 {title, html} */
export async function getChapter(source, chapterUrl, fetchImpl = fetch) {
  const doc = await fetchHtml(chapterUrl, fetchImpl)
  const title = source.chapterTitle ? applySelector(doc, source.chapterTitle, chapterUrl) : ''
  const body = doc.querySelector(source.chapterContent)
  return { title, html: body ? body.innerHTML : '' }
}
