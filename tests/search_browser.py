"""Run with Playwright and Chromium against python -m http.server 8876 -b 127.0.0.1."""

import io, json, shutil, zipfile
from playwright.sync_api import sync_playwright


def epub():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr(
            "book.opf",
            '<package><metadata><title>Lantern</title></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>',
        )
        z.writestr(
            "c.xhtml",
            "<html><body><h2>灯火</h2><p>Amber &amp; &lt;sun&gt;</p><p>仅此一本</p></body></html>",
        )
    return dict(
        name="lantern.epub", mimeType="application/epub+zip", buffer=buf.getvalue()
    )


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    ctx = browser.new_context(
        viewport=dict(width=320, height=700), is_mobile=True, has_touch=True
    )
    ctx.set_default_timeout(7000)
    p = ctx.new_page()
    p.goto("http://127.0.0.1:8876")
    p.evaluate("navigator.serviceWorker.ready.then(()=>true)")
    ctx.set_offline(True)

    def search(q):
        p.fill("#book-query", q)
        p.press("#book-query", "Enter")
        p.wait_for_function(
            "!document.querySelector('#book-status').textContent.includes('正在')"
        )

    def snapshot():
        return p.evaluate("async()=> (await import('./src/core/db.js')).exportBackup()")

    txt = "第一章 起点\n星光 A+B <word>\n第二章 终点\n星光与海 A+B <word>"
    p.set_input_files(
        "#file-input",
        [dict(name="river.txt", mimeType="text/plain", buffer=txt.encode()), epub()],
    )
    p.wait_for_selector(".book:nth-child(2)")
    p.tap('.book:has-text("river")')
    p.tap("#btn-bookmark")
    p.wait_for_selector('#btn-bookmark:has-text("已收藏")')
    before = snapshot()
    p.tap("#reader-find")
    search("仅此一本")
    assert "没有匹配" in p.inner_text("#book-status")
    search("星光")
    hits = p.locator("#book-hits button")
    assert hits.count() == 2 and "第二章" in hits.nth(1).inner_text()
    search("a+b <word>")
    assert hits.count() == 2 and not p.locator("#book-hits word").count()
    assert p.evaluate(
        "document.querySelector('#book-search').scrollWidth<=document.querySelector('#book-search').clientWidth"
    )
    assert before["books"] == snapshot()["books"]
    hits.nth(1).tap()
    assert "2/2" in p.inner_text("#reader-progress")
    assert snapshot()["bookmarks"] == before["bookmarks"]
    p.tap("#reader-find")
    search("星光")
    p.tap("#book-clear")
    assert not hits.count() and not p.input_value("#book-query")
    p.tap("#book-close")
    p.tap("#reader-back")
    p.tap('.book:has-text("Lantern")')
    p.tap("#reader-find")
    assert not p.input_value("#book-query")
    search("amber & <sun>")
    assert hits.count() == 1 and not p.locator("#book-hits sun").count()
    search("星光")
    assert not hits.count()
    p.reload()
    p.tap('.book:has-text("river")')
    assert "2/2" in p.inner_text("#reader-progress")
    p.tap("#reader-find")
    assert not p.input_value("#book-query")
    search("星光")
    b = ctx.new_page()
    b.goto(p.url)
    b.once("dialog", lambda d: d.accept())
    b.tap('.book:has-text("river") .del')
    p.wait_for_selector("#shelf.active .book:only-child")
    assert not p.input_value("#book-query") and not hits.count()
    legacy = dict(
        id="old",
        title="Old",
        progress=0,
        chapterIndex=0,
        chapters=[dict(title="<old>", html="<p>Old &amp; gold</p>")],
    )
    p.tap("[data-view=settings]")
    p.once("dialog", lambda d: d.accept())
    with p.expect_event("dialog"):
        p.set_input_files(
            "#import-data-file",
            dict(
                name="legacy.json",
                mimeType="application/json",
                buffer=json.dumps(dict(books=[legacy], sources=[])).encode(),
            ),
        )
    p.reload()
    p.tap('[data-id="old"]')
    p.tap("#reader-find")
    search("OLD & gold")
    assert (
        hits.count() == 1
        and "<old>" in hits.inner_text()
        and not p.locator("#book-hits old").count()
    )
    browser.close()
    print("PASS")
