"""Run from repo root with Playwright, Chromium and git tag v0.1.1 available."""

import io, zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil, subprocess
from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=root, **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def install(name):
    p = ctx.new_page()
    p.set_default_timeout(5000)
    p.goto(origin + "/" + name + "/")
    p.evaluate("navigator.serviceWorker.ready.then(()=>true)")
    p.wait_for_function("!!navigator.serviceWorker.controller")
    return p


def update(p, script):
    (root / p.url.split("/")[-2] / "sw.js").write_text(script)
    p.evaluate(
        """async()=>{const r=await navigator.serviceWorker.ready
    const changed=new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',()=>resolve(true),{once:true}))
    await r.update()
    await changed; if(r.active.state!=='activated') await new Promise(resolve=>r.active.addEventListener('statechange',resolve,{once:true}));return true}"""
    )


def get(p, url):
    return p.evaluate("url=>fetch(url).then(r=>r.text()).catch(()=>null)", url)


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    root = Path(tmp)
    old = subprocess.check_output(["git", "show", "v0.1.1:sw.js"], text=True)
    for name in ["a", "b"]:
        dest = root / name
        dest.mkdir()
        for folder in ["src", "icons"]:
            shutil.copytree(folder, dest / folder)
        for file in ["index.html", "manifest.webmanifest"]:
            shutil.copy(file, dest / file)
        (dest / "sw.js").write_text(old)
    feed = root / "b/feed.xml"
    feed.write_text("first")
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    origin = "http://127.0.0.1:" + str(server.server_port)
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    ctx = browser.new_context()
    a, b = install("a"), install("b")
    assert get(a, "/b/feed.xml") == "first"
    a.wait_for_function("async()=>!!await caches.match('/b/feed.xml')")
    feed.write_text("second")
    assert get(b, "/b/feed.xml") == "first"  # legacy shared response
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(
            "book.opf",
            '<package><manifest><item id="cover" href="cover.svg" media-type="image/svg+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>',
        )
        z.writestr(
            "cover.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13"><circle r="5"/></svg>',
        )
        z.writestr(
            "c.xhtml", '<html><body><p>Demo</p><img src="cover.svg"/></body></html>'
        )
    a.set_input_files(
        "#file-input",
        dict(name="demo.epub", mimeType="application/epub+zip", buffer=buf.getvalue()),
    )
    a.click(".book")
    a.click("#btn-bookmark")
    a.wait_for_selector('#btn-bookmark:has-text("已收藏")')

    def snapshot():
        return a.evaluate(
            """async()=>{const {books,bookmarks}=await (await import('./src/core/db.js')).exportBackup()
        return [books,bookmarks]}"""
        )

    before = snapshot()
    assert before[0][0]["progress"] == 100 and len(before[1]) == 1
    new = Path("sw.js").read_text()
    update(a, new)
    assert get(a, "/b/feed.xml") == "second"
    assert b.evaluate(
        "async()=>!!await (await caches.open('pocket-reader-v4')).match('./index.html')"
    )
    update(b, new)
    assert get(b, "./feed.xml") == "second"
    # A foreign cache entry must never override the installed shell.
    a.evaluate("""async()=>{const c=await caches.open('pocket-reader-v4')
    await c.put('./src/app.js',new Response('stale'))}""")
    assert "refreshShelf" in get(a, "./src/app.js")
    (root / "a/opds.xml").write_text("local")
    assert get(a, "./opds.xml") == "local"
    assert get(a, "./src/app.js?query=1")
    assert get(a, "/b/src/app.js")

    def shells():
        return a.evaluate(
            """async()=>Promise.all((await caches.keys()).filter(k=>k.startsWith('pocket-reader:')).map(async k=>
        (await (await caches.open(k)).keys()).map(r=>r.url)))"""
        )

    installed = shells()
    assert len(installed) == 2
    for urls in installed:
        assert len(urls) == 15 and len({url.split("/")[3] for url in urls}) == 1
        assert all("?" not in url and ".xml" not in url for url in urls)
    update(a, new.replace("prefix + '10'", "prefix + '11'"))
    assert len(shells()) == 2
    server.shutdown()
    server.server_close()
    ctx.set_offline(True)
    for p in (a, b):
        p.reload()
        p.wait_for_selector(".book")
        assert (
            p.locator(".cover img").evaluate(
                "async i=>{await i.decode();return i.naturalWidth}"
            )
            == 13
        )
        assert get(p, "/b/feed.xml") is None
        assert get(p, "./src/app.js?query=1") is None
    assert snapshot() == before
    a.goto(origin + "/a/index.html")
    a.click(".book")
    assert (
        a.locator("#reader-content img").evaluate(
            "async i=>{await i.decode();return i.naturalWidth}"
        )
        == 13
    )
    a.click("#btn-style")
    a.wait_for_selector("[data-bm]")
    browser.close()
    print("PASS")
