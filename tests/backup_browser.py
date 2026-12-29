"""Run against python -m http.server 8876 -b 127.0.0.1 from the repo root. Requires Playwright and Chromium."""

from playwright.sync_api import sync_playwright
import json, shutil

pw = sync_playwright().start()
browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
p = browser.new_page(viewport={"width": 1280, "height": 960})
p.set_default_timeout(10000)
msgs = []


def dialog(d):
    msgs.append(d.message)
    d.accept()


p.on("dialog", dialog)
p.on("pageerror", lambda e: print(e))
p.goto("http://127.0.0.1:8876")
p.evaluate("navigator.serviceWorker.ready.then(()=>true)")
p.context.set_offline(True)


def state():
    return p.evaluate(
        """async()=>{const db=await (await import('./src/core/db.js')).openDB()
    return Promise.all(['books','sources','bookmarks'].map(n=>new Promise(resolve=>{
    const r=db.transaction(n).objectStore(n).getAll();r.onsuccess=()=>resolve(r.result)})))}"""
    )


def restore(data):
    with p.expect_event("dialog"):
        p.set_input_files(
            "#import-data-file",
            dict(
                name="test.json",
                mimeType="application/json",
                buffer=data if isinstance(data, bytes) else json.dumps(data).encode(),
            ),
        )
    print(msgs[-1][:45])


p.set_input_files(
    "#file-input",
    dict(
        name="demo.txt",
        mimeType="text/plain",
        buffer="第一章 开始\n甲\n第二章 中间\n乙\n第三章 结束\n丙".encode(),
    ),
)
p.click(".book")
p.press("#reader-next", "Enter")
p.click("#btn-bookmark")
p.wait_for_selector('#btn-bookmark:has-text("已收藏")')
p.click("#reader-back")
p.click("[data-view=sources]")
p.click("#source-add")
rule = dict(
    id="r1",
    name="demo",
    searchUrl="https://example.invalid/{key}",
    searchList="a",
    catalogList="a",
    chapterContent="p",
    searchTitle="a",
    searchLink="a",
    catalogLink="a",
)
p.fill("#source-json", json.dumps(rule))
p.click("#source-save")
p.wait_for_selector(".source-card")
p.click("[data-view=settings]")
with p.expect_download() as dl:
    p.click("#export-data")
data = json.loads(dl.value.path().read_text())
before = state()
b = before[0][0]
print(data.keys(), b["chapterIndex"], b["progress"])
assert b["chapterIndex"] == 1
bad = dict(data, books=[dict(b, title="changed"), {}])
restore(bad)
print("unchanged", before == state())
assert state() == before and data["bookmarks"] == before[2]
for invalid in [
    b"{",
    {},
    dict(data, version=2),
    dict(data, books=[b, b]),
    dict(data, sources=[dict(rule, searchUrl="")]),
    dict(
        data,
        books=[
            dict(b, chapters=[dict(title="bad", html='<p onclick="x">test</p>')] * 3)
        ],
    ),
    dict(data, bookmarks=[dict(before[2][0], chapterIndex=99)]),
    dict(data, books=[dict(b, chapterIndex=-1)]),
]:
    restore(invalid)
    assert msgs[-1].startswith("导入失败") and state() == before
other = dict(
    data,
    books=[dict(b, id="new")],
    sources=[dict(rule, id="new")],
    bookmarks=[dict(before[2][0], bookId="new", id="new")],
)
p.evaluate("""()=>{const add=IDBObjectStore.prototype.add
IDBObjectStore.prototype.add=function(item){
 const r=add.call(this,item)
 if(this.name==='bookmarks')r.onsuccess=()=>{window.aborted=true;this.transaction.abort()}
 return r
}}""")
restore(other)
assert p.evaluate("window.aborted") and "中止" in msgs[-1] and state() == before
p.reload()
assert state() == before


def clear():
    p.evaluate("""async()=>{const db=await (await import('./src/core/db.js')).openDB()
    const names=['books','sources','bookmarks'],t=db.transaction(names,'readwrite')
    names.forEach(n=>t.objectStore(n).clear())
    return new Promise(resolve=>t.oncomplete=()=>resolve(true))}""")


clear()
restore(dict(books=data["books"], sources=data["sources"], exportAt=data["exportAt"]))
assert state() == before[:2] + [[]]
clear()
restore(data)
assert state() == before
restore(
    dict(
        data,
        books=[dict(b, progress=0, chapterIndex=0)],
        sources=[dict(rule, name="old")],
    )
)
assert state() == before
p.reload()
p.click(".book")
assert "2/3" in p.inner_text("#reader-progress")
p.press("#reader-prev", "Enter")
p.click("#btn-style")
p.click("[data-bm]")
assert "2/3" in p.inner_text("#reader-progress")
assert state() == before
browser.close()
pw.stop()
print("PASS")
