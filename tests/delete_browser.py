"""Run with Playwright and Chromium against python -m http.server 8876 -b 127.0.0.1."""

import shutil, json
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    ctx = browser.new_context()
    ctx.set_default_timeout(5000)
    dialogs = []

    def accept(d):
        dialogs.append(d.message)
        d.accept()

    def page():
        p = ctx.new_page()
        p.on("dialog", accept)
        p.goto("http://127.0.0.1:8876")
        p.evaluate("navigator.serviceWorker.ready.then(()=>true)")
        return p

    a = page()

    def state():
        return a.evaluate(
            """async()=>{const db=await (await import('./src/core/db.js')).openDB()
        const names=['books','bookmarks','sources']
        const t=db.transaction(names)
        const reads=names.map(n=>t.objectStore(n).getAll())
        return new Promise(resolve=>t.oncomplete=()=>resolve(reads.map(r=>r.result)))}"""
        )

    def mark(p):
        p.click("#btn-bookmark")
        p.wait_for_selector('#btn-bookmark:has-text("已收藏")')

    def remove():
        a.click('[data-del="' + id + '"]')
        a.wait_for_selector('[data-del="' + id + '"]', state="detached")

    a.set_input_files(
        "#file-input",
        [
            dict(
                name=name + ".txt",
                mimeType="text/plain",
                buffer="第一章 开始\n甲\n第二章 中间\n乙".encode(),
            )
            for name in ["one", "two"]
        ],
    )
    a.wait_for_selector(".book:nth-child(2)")
    a.locator(".book").nth(1).click()
    mark(a)
    a.click("#reader-back")
    id = a.locator(".book").first.get_attribute("data-id")
    b = page()
    ctx.set_offline(True)
    b.locator(".book").first.click()
    mark(b)
    # One unrelated orphan from an older version must stay untouched.
    a.evaluate("""async()=>{const db=await import('./src/core/db.js')
    await db.putSource({id:'rule',name:'Demo',searchUrl:'https://example.invalid/{key}',searchList:'a',catalogList:'a',chapterContent:'p',searchTitle:'a',searchLink:'a',catalogLink:'a'})
    const t=(await db.openDB()).transaction('bookmarks','readwrite')
    t.objectStore('bookmarks').add({id:'orphan',bookId:'absent',chapterIndex:0,label:'Old'})
    }""")
    before = state()
    assert list(map(len, before)) == [2, 3, 1]
    # A stale reader may only update progress, never stale metadata.
    a.evaluate(
        """async id=>{const db=await import('./src/core/db.js')
    const book=await db.getBook(id)
    await db.putBook({...book,title:'Updated'})}""",
        id,
    )
    b.press("#reader-next", "Enter")
    b.wait_for_selector('#reader-progress:has-text("2/2")')
    before = state()
    assert before[0][0]["title"] == "Updated" and before[0][0]["chapterIndex"] == 1
    # Abort after deleting a bookmark, while both stores are dirty.
    a.evaluate("""()=>{const del=IDBObjectStore.prototype.delete
    IDBObjectStore.prototype.delete=function(key){
      const req=del.call(this,key)
      if(this.name==='bookmarks')req.onsuccess=()=>this.transaction.abort()
      return req
    }}""")
    with a.expect_event("dialog", predicate=lambda d: d.type == "alert"):
        a.click('[data-del="' + id + '"]')
    assert state() == before and "删除失败" in dialogs[-1]
    a.reload()
    remove()
    expected = [before[0][1:], [m for m in before[1] if m["bookId"] != id], before[2]]
    assert state() == expected
    b.click("#btn-bookmark")
    b.wait_for_selector("#shelf.active .book:only-child")
    assert "未保存书签" in dialogs[-1] and state() == expected

    def restore():
        a.click("[data-view=settings]")
        backup = dict(books=[before[0][0]], sources=[])
        with a.expect_event("dialog"):
            a.set_input_files(
                "#import-data-file",
                dict(
                    name="legacy.json",
                    mimeType="application/json",
                    buffer=json.dumps(backup).encode(),
                ),
            )
        assert "导入完成" in dialogs[-1]
        a.reload()
        a.wait_for_selector(".book:nth-child(2)")
        b.reload()
        b.wait_for_selector(".book:nth-child(2)")

    restore()
    b.click('[data-id="' + id + '"]')
    b.wait_for_selector('#reader-progress:has-text("2/2")')
    remove()
    b.press("#reader-prev", "Enter")
    b.wait_for_selector("#shelf.active .book:only-child")
    assert "未保存阅读进度" in dialogs[-1] and state() == expected
    restore()
    remove()
    b.click('[data-del="' + id + '"]')
    b.wait_for_selector(".book:only-child")
    assert "此书已删除" in dialogs[-1] and state() == expected
    a.reload()
    a.wait_for_selector(".book:only-child")
    assert state() == expected
    # A different import with the same ID and a different creation time.
    restore()
    b.click('[data-id="' + id + '"]')
    remove()
    replacement = dict(
        before[0][0], addedAt=before[0][0]["addedAt"] + 1, title="Replacement"
    )
    a.evaluate("async b=> (await import('./src/core/db.js')).putBook(b)", replacement)
    after = state()
    with b.expect_event("dialog"):
        b.press("#reader-prev", "Enter")
    assert "未保存阅读进度" in dialogs[-1] and state() == after
    browser.close()
    print("PASS")
