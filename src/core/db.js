/**
 * Pocket Reader 持久化层 —— IndexedDB，零依赖。
 * 所有数据只存在用户本机浏览器，不上传任何内容。
 */

import { pickReaderStyle } from './backup.js'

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

// Serialize the existence check with the write, even across tabs. An old
// reader must never upsert a deleted book or replace a newer record.
async function changeExisting(book, withMarks, change) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const t = db.transaction(withMarks ? ['books', 'bookmarks'] : ['books'], 'readwrite')
    const books = t.objectStore('books')
    const read = books.get(book.id)
    let changed = false
    t.oncomplete = () => resolve(changed)
    t.onabort = () => reject(t.error || new Error('写入中止'))
    read.onsuccess = () => {
      const stored = read.result
      if (!stored || stored.addedAt !== book.addedAt) return
      changed = change(stored, books, withMarks && t.objectStore('bookmarks'))
    }
  })
}

export function deleteBook(book) {
  return changeExisting(book, true, (stored, books, marks) => {
    books.delete(stored.id)
    const keys = marks.index('bookId').getAllKeys(stored.id)
    keys.onsuccess = () => {
      for (const key of keys.result) marks.delete(key)
    }
    return true
  })
}

export function saveProgress(book, chapterIndex, progress) {
  return changeExisting(book, false, (stored, books) => {
    if (!stored.chapters[chapterIndex] || stored.chapters.length !== book.chapters.length) return false
    books.put({ ...stored, chapterIndex, progress })
    return true
  })
}

/* ---------- Sources（用户自定义书源规则） ---------- */
export function putSource(source) { return tx('sources', 'readwrite', s => s.put(source)) }
export function getSource(id) { return tx('sources', 'readonly', s => s.get(id)) }
export function allSources() { return tx('sources', 'readonly', s => s.getAll()) }
export function deleteSource(id) { return tx('sources', 'readwrite', s => s.delete(id)) }

/* ---------- Bookmarks ---------- */
export function addBookmark(book, chapterIndex) {
  return changeExisting(book, true, (stored, books, marks) => {
    const chapter = stored.chapters[chapterIndex]
    if (!chapter || stored.chapters.length !== book.chapters.length) return false
    marks.add({ id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2), bookId: stored.id, chapterIndex, label: chapter.title })
    return true
  })
}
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
    const t = db.transaction([...backupStores, 'settings'])
    const data = { version: 1, exportAt: Date.now() }
    const style = t.objectStore('settings').get('reader-style')
    style.onsuccess = () => {
      const value = pickReaderStyle(style.result?.value)
      if (value) data.readerStyle = value
    }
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
export async function mergeBackup({ books, sources, bookmarks, readerStyle }) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const stores = readerStyle ? [...backupStores, 'settings'] : backupStores
    const t = db.transaction(stores, 'readwrite')
    let skipped = 0
    let keptStyle = false
    let activeStyle = readerStyle
    t.oncomplete = () => resolve({ skipped, keptStyle, activeStyle })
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
      if (readerStyle) {
        const settings = t.objectStore('settings')
        const check = settings.get('reader-style')
        check.onsuccess = () => {
          if (check.result) {
            keptStyle = true
            activeStyle = pickReaderStyle(check.result.value)
          } else {
            settings.add({ id: 'reader-style', value: readerStyle })
          }
        }
      }
    } catch (err) {
      t.abort()
      reject(err)
    }
  })
}
