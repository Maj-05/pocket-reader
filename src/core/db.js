/**
 * Pocket Reader 持久化层 —— IndexedDB，零依赖。
 * 所有数据只存在用户本机浏览器，不上传任何内容。
 */

const DB_NAME = 'pocket-reader'
const DB_VER = 1
const STORES = ['books', 'sources', 'bookmarks', 'settings']

let dbPromise = null

export function openDB() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER)
    req.onupgradeneeded = () => {
      const db = req.result
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const os = db.createObjectStore(name, { keyPath: 'id' })
          if (name === 'bookmarks') os.createIndex('bookId', 'bookId', { unique: false })
        }
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

async function tx(store, mode, fn) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode)
    const s = t.objectStore(store)
    let out
    const req = fn(s)
    if (req && req.onsuccess !== undefined) {
      req.onsuccess = () => { out = req.result }
    }
    t.oncomplete = () => resolve(out)
    t.onerror = () => reject(t.error)
  })
}

/* ---------- Books ---------- */
export function putBook(book) { return tx('books', 'readwrite', s => s.put(book)) }
export function getBook(id) { return tx('books', 'readonly', s => s.get(id)) }
export function allBooks() { return tx('books', 'readonly', s => s.getAll()) }
export function deleteBook(id) { return tx('books', 'readwrite', s => s.delete(id)) }

/* ---------- Sources（用户自定义书源规则） ---------- */
export function putSource(source) { return tx('sources', 'readwrite', s => s.put(source)) }
export function getSource(id) { return tx('sources', 'readonly', s => s.get(id)) }
export function allSources() { return tx('sources', 'readonly', s => s.getAll()) }
export function deleteSource(id) { return tx('sources', 'readwrite', s => s.delete(id)) }

/* ---------- Bookmarks ---------- */
export function putBookmark(bm) { return tx('bookmarks', 'readwrite', s => s.put(bm)) }
export function bookmarksOf(bookId) {
  return tx('bookmarks', 'readonly', s => s.index('bookId').getAll(bookId))
}
export function deleteBookmark(id) { return tx('bookmarks', 'readwrite', s => s.delete(id)) }

/* ---------- Settings ---------- */
export function putSetting(setting) { return tx('settings', 'readwrite', s => s.put(setting)) }
export function getSetting(id) { return tx('settings', 'readonly', s => s.get(id)) }
