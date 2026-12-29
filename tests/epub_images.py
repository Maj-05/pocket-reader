"""Run alongside python -m http.server 8876 -b 127.0.0.1 with Playwright and Chromium."""

import io, json, shutil, zipfile
from playwright.sync_api import sync_playwright


def epub(p):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr(
            "META-INF/container.xml",
            '<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>',
        )
        z.writestr(
            "content.opf",
            '<package><metadata><title>Shapes</title></metadata><manifest><item id="cover" href="cover.png" media-type="image/png"/><item id="art" href="art.png" media-type="image/png"/><item id="bad" href="bad.png" media-type="image/png"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>',
        )
        z.writestr(
            "c.xhtml",
            '<html><body><h1>Demo</h1><p>Offline text</p><img src="art.png"/><img src="bad.png"/></body></html>',
        )
        for name, size in [("cover.png", 12), ("art.png", 17)]:
            z.writestr(
                name,
                bytes(
                    p.evaluate(
                        """async size=>{const c=document.createElement('canvas');c.width=c.height=size;c.getContext('2d').fillRect(0,0,size,size);return Array.from(new Uint8Array(await (await new Promise(r=>c.toBlob(r))).arrayBuffer()))}""",
                        size,
                    )
                ),
            )
        z.writestr("bad.png", b"broken")
    return dict(
        name="shapes.epub", mimeType="application/epub+zip", buffer=buf.getvalue()
    )


def page():
    p = browser.new_context(
        viewport=dict(width=390, height=844), is_mobile=True, has_touch=True
    ).new_page()
    p.set_default_timeout(5000)
    p.goto("http://127.0.0.1:8876")
    p.evaluate("navigator.serviceWorker.ready.then(()=>true)")
    p.context.set_offline(True)
    return p


def inspect(p):
    def width(sel):
        return p.locator(sel).first.evaluate(
            "async i=>{await i.decode().catch(()=>{});return i.naturalWidth}"
        )

    p.wait_for_selector(".book")
    cover = width(".cover img")
    p.tap(".book")
    assert "Offline text" in p.inner_text("#reader-content")
    art = width("#reader-content img")
    p.tap("#reader-back")
    return cover, art


def restore(p, data):
    p.tap("[data-view=settings]")
    p.once("dialog", lambda d: d.accept())
    with p.expect_event("dialog") as dialog:
        p.set_input_files(
            "#import-data-file",
            dict(
                name="backup.json",
                mimeType="application/json",
                buffer=json.dumps(data).encode(),
            ),
        )
    return dialog.value.message


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    p = page()
    p.set_input_files("#file-input", epub(p))
    assert inspect(p) == (12, 17)
    p.tap("[data-view=settings]")
    with p.expect_download() as dl:
        p.tap("#export-data")
    data = json.loads(dl.value.path().read_text())
    p.reload()
    assert inspect(p) == (12, 17)
    ctx = p.context
    p.close()
    p = ctx.new_page()
    p.goto("http://127.0.0.1:8876")
    assert inspect(p) == (12, 17)
    p.context.close()
    p = page()
    assert "导入完成" in restore(p, data)
    p.reload()
    assert inspect(p) == (12, 17)
    assert p.locator("#reader-content img").count() == 1
    book = data["books"][0]
    assert book["cover"].startswith("data:image/png;base64,")
    assert "blob:" not in json.dumps(data)
    assert "跳过 1 条" in restore(p, data)

    def books():
        return p.evaluate("async()=> (await import('./src/core/db.js')).allBooks()")

    assert books() == [book]
    for cover in [
        "https://example.invalid/a.png",
        "data:text/html;base64,QUJD",
        "data:image/png;base64,?",
    ]:
        assert "导入失败" in restore(
            p, dict(data, books=[dict(book, id="bad", cover=cover)])
        )
        assert books() == [book]
    p.evaluate("""()=>{const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(item){
    const r=add.call(this,item)
    r.onsuccess=()=>this.transaction.abort()
    return r
    }}""")
    assert "中止" in restore(p, dict(data, books=[dict(book, id="extra")]))
    assert books() == [book]
    p.reload()
    legacy = dict(
        book,
        id="legacy",
        cover="blob:null/expired",
        chapters=[
            dict(
                title="legacy",
                html='<p>Old text</p><img src="blob:null/expired" alt="">',
            )
        ],
    )
    assert "导入完成" in restore(p, dict(data, books=[legacy]))
    assert legacy in books()
    browser.close()
    print("PASS")
