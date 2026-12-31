"""Run against python -m http.server 8876 -b 127.0.0.1 with Chromium and Playwright."""

import shutil, io, zipfile
from playwright.sync_api import sync_playwright


def search(q):
    p.click("#reader-find")
    p.fill("#book-query", q)
    p.press("#book-query", "Enter")
    p.locator("#book-hits button").first.click()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    for width in [320, 390, 1440]:
        ctx = browser.new_context(
            viewport=dict(width=width, height=800),
            has_touch=width < 500,
            is_mobile=width < 500,
        )
        p = ctx.new_page()
        p.set_default_timeout(6000)
        p.goto("http://127.0.0.1:8876")
        p.evaluate("navigator.serviceWorker.ready.then(()=>true)")
        ctx.set_offline(True)
        txt = (
            "第一章 起点\n开始\n第二章 山海\n"
            + "潮声。\n\n" * 90
            + "首处 星光 A+B [x] <海>\n\n"
            + "远方。\n\n" * 60
            + "末处 星光 A+B [x] <海>"
        )
        p.set_input_files(
            "#file-input",
            dict(name="sea.txt", mimeType="text/plain", buffer=txt.encode()),
        )
        p.click(".book")
        search("星光 a+b [x] <海>")

        def visible():
            box = p.locator("#reader-content mark").first.bounding_box()
            assert 0 <= box["x"] < width and 80 < box["y"] < 730, box
            assert p.locator("#exit-hit").is_visible()

        visible()
        assert p.locator("#reader-content mark").all_text_contents() == [
            "星光 A+B [x] <海>"
        ]
        assert p.locator("#reader-content p:has(mark)").inner_text().startswith("首处")
        assert not p.locator("#reader-content 海").count()
        assert "2/2" in p.inner_text("#reader-progress")

        def snapshot():
            return p.evaluate(
                "async()=> (await import('./src/core/db.js')).exportBackup()"
            )

        p.click("#btn-bookmark")
        p.wait_for_selector('#btn-bookmark:has-text("已收藏")')
        before = snapshot()
        y = p.evaluate("scrollY")
        p.click("#exit-hit")
        assert (
            not p.locator("#reader-content mark").count()
            and abs(p.evaluate("scrollY") - y) < 2
        )
        assert (
            before["books"] == snapshot()["books"]
            and before["bookmarks"] == snapshot()["bookmarks"]
        )
        search("星光")
        p.reload()
        p.click(".book")
        assert not p.locator("#reader-content mark").count() and not p.input_value(
            "#book-query"
        )
        assert "2/2" in p.inner_text("#reader-progress")
        search("星光")
        p.click("#reader-back")
        assert not p.locator("#reader-content mark").count()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("mimetype", "application/epub+zip")
            z.writestr(
                "book.opf",
                '<package><metadata><title>Rain</title></metadata><manifest><item id="ch" href="ch.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch"/></spine></package>',
            )
            z.writestr(
                "ch.xhtml",
                "<html><body><h2>山</h2>"
                + "<p>微雨。</p>" * 80
                + "<p>雨声 &amp; 云<br/>Moon [1]</p>"
                + "<p>晚霞。</p>" * 40
                + "</body></html>",
            )
        p.set_input_files(
            "#file-input",
            dict(
                name="rain.epub", mimeType="application/epub+zip", buffer=buf.getvalue()
            ),
        )
        p.click('.book:has-text("Rain")')
        assert p.locator("#exit-hit").is_hidden()
        for paginate in [False, True]:
            if paginate:
                p.click("#btn-style")
                p.check("#set-paginate")
                p.click("#style-close")
            search("雨声 & 云 moon [1]")
            visible()
            assert p.locator("#reader-content mark").all_text_contents() == [
                "雨声 & 云",
                "Moon [1]",
            ]
            assert p.locator("#reader-content br").count() == 1
            p.click("#exit-hit")
        # Simulate a reader layout with extra text before the indexed passage.
        p.evaluate("""() => {
          const el = document.querySelector('#reader-content')
          const replace = el.replaceChildren.bind(el)
          el.replaceChildren = fragment => replace('Unmapped prefix', fragment)
        }""")
        search("雨声")
        assert not p.locator("#reader-content mark").count()
        assert p.locator("#exit-hit").is_hidden()
        assert p.locator("#reader-content").evaluate("el => el.scrollLeft") == 0
        assert p.locator("#reader-content").bounding_box()["y"] < 200
        print(width, "PASS")
        ctx.close()
    browser.close()
