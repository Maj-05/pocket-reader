"""Run with Playwright and Chromium against python -m http.server 8876 -b 127.0.0.1."""

import json, shutil
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    p = browser.new_page()
    p.set_default_timeout(5000)
    urls = []

    def block(route):
        urls.append(route.request.url)
        route.abort()

    p.context.route("https://example.invalid/**", block)
    p.goto("http://127.0.0.1:8876")
    p.evaluate("navigator.serviceWorker.ready.then(()=>true)")
    p.context.set_offline(True)

    def restore(book):
        p.once("dialog", lambda d: d.accept())
        with p.expect_event("dialog") as dialog:
            p.set_input_files(
                "#import-data-file",
                dict(
                    name="demo.json",
                    mimeType="application/json",
                    buffer=json.dumps(dict(books=[book], sources=[])).encode(),
                ),
            )
        return dialog.value.message

    html = "<h2>Heading</h2><p>One<br>Two &amp; Three</p>"
    book = dict(
        id="book",
        title="Demo",
        chapterIndex=0,
        progress=0,
        chapters=[dict(title="First", html=html)],
    )
    p.click("[data-view=settings]")
    assert "导入完成" in restore(book)
    remote = "https://example.invalid/sample.png"
    legacy = dict(
        book,
        id="legacy",
        cover=remote,
        chapters=[
            dict(
                title="Old",
                html=html
                + '<section><p class="sample">Plain text</p><img src="'
                + remote
                + '?body"></section>',
            )
        ],
    )
    for invalid in [
        legacy,
        dict(legacy, cover=None),
        dict(book, id="bad", progress="invalid"),
    ]:
        assert "导入失败" in restore(invalid)
    assert p.evaluate("async()=> (await import('./src/core/db.js')).allBooks()") == [
        book
    ]
    # Simulate a shelf populated before JSON validation was introduced.
    p.evaluate("async b=> (await import('./src/core/db.js')).putBook(b)", legacy)
    p.reload()
    p.click('[data-id="legacy"]')
    p.wait_for_load_state("networkidle")
    assert not urls
    assert (
        p.locator(
            '#reader-content section, #reader-content [class], #reader-content img, [data-id="legacy"] img'
        ).count()
        == 0
    )
    assert "Plain text" in p.inner_text("#reader-content")
    assert p.locator("#reader-content h2").inner_text() == "Heading"
    assert p.locator("#reader-content br").count() == 1
    assert "Two & Three" in p.inner_text("#reader-content")
    p.click("#reader-back")
    p.click('[data-id="book"]')
    assert p.inner_html("#reader-content") == html
    p.click("#btn-bookmark")
    p.wait_for_selector('#btn-bookmark:has-text("已收藏")')
    p.reload()
    p.click('[data-id="book"]')
    p.click("#btn-style")
    p.wait_for_selector("[data-bm]")
    assert not urls
    assert (
        p.evaluate(
            "async()=> (await (await import('./src/core/db.js')).getBook('legacy')).chapters"
        )
        == legacy["chapters"]
    )
    p.reload()
    p.click("[data-view=settings]")
    txt = dict(
        book,
        id="txt",
        chapters=[dict(title="TXT", html="", text="<p>Literal</p>\n\nSecond")],
    )
    assert "导入完成" in restore(txt)
    p.reload()
    p.click('[data-id="txt"]')
    assert p.locator("#reader-content p").all_text_contents() == [
        "<p>Literal</p>",
        "Second",
    ]
    assert not urls
    browser.close()
    print("PASS")
