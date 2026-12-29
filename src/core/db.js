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

const backupStores = ['books', 'sources', 'bookmarks']

export async function exportBackup() {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const t = db.transaction(backupStores)
    const data = { version: 1, exportAt: Date.now() }
    for (const name of backupStores) {
      const request = t.objectStore(name).getAll()
      request.onsuccess = () => { data[name] = request.result }
    }
    t.onabort = () => reject(t.error || new Error('读取失败'))
    t.oncomplete = () => {
      // Older versions left orphan bookmarks after deleting a book.
      const ids = new Set(data.books.map(book => book.id))
      data.bookmarks = data.bookmarks.filter(mark => ids.has(mark.bookId))
      resolve(data)
    }
  })
}

// Check and insert in the same transaction, including across concurrent tabs.
export async function mergeBackup({ books, sources, bookmarks }) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const t = db.transaction(backupStores, 'readwrite')
    let skipped = 0
    t.oncomplete = () => resolve(skipped)
    t.onabort = () => reject(new Error('写入中止，请检查设备可用空间'))
    const conflicts = new Set()
    function insert(name, item) {
      const store = t.objectStore(name)
      const check = store.getKey(item.id)
      check.onsuccess = () => {
        if (check.result !== undefined || (name === 'bookmarks' && conflicts.has(item.bookId))) {
          skipped++
          if (name === 'books') conflicts.add(item.id)
        } else {
          store.add(item)
        }
      }
    }
    try {
      for (const book of books) insert('books', book)
      for (const source of sources) insert('sources', source)
      // Queue bookmark checks after all book checks so a collision cannot
      // attach bookmarks to a different local book with the same ID.
      for (const mark of bookmarks) insert('bookmarks', mark)
    } catch (err) {
      t.abort()
      reject(err)
    }
  })
}
