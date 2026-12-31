"""Run with Playwright and Chromium against python -m http.server 8876 -b 127.0.0.1."""

import json, shutil
from playwright.sync_api import sync_playwright


def page(ctx):
    p = ctx.new_page()
    p.set_default_timeout(5000)
    p.goto("http://127.0.0.1:8876")
    p.evaluate("navigator.serviceWorker.ready.then(()=>true)")
    ctx.set_offline(True)
    return p


def export(p):
    p.click("[data-view=settings]")
    with p.expect_download() as d:
        p.click("#export-data")
    return json.loads(d.value.path().read_text())


def restore(p, data):
    p.click("[data-view=settings]")
    p.once("dialog", lambda d: d.accept())
    with p.expect_event("dialog") as d:
        p.set_input_files(
            "#import-data-file",
            dict(
                name="demo.json",
                mimeType="application/json",
                buffer=json.dumps(data).encode(),
            ),
        )
    return d.value.message


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
    p = page(browser.new_context())
    p.set_input_files(
        "#file-input", dict(name="demo.txt", mimeType="text/plain", buffer=b"Words")
    )
    p.click(".book")
    p.click("#btn-style")
    p.fill("#set-font-size", "24")
    p.fill("#set-line-height", "2.1")
    p.fill("#set-width", "55")
    p.select_option("#set-theme", "dark")
    p.check("#set-paginate")
    p.click("#style-close")
    p.click("#reader-back")
    data = export(p)
    style = dict(fontSize=24, lineHeight=2.1, width=55, theme="dark", paginate=True)
    assert data["readerStyle"] == style and data["version"] == 1
    p.evaluate("""async()=>{const db=await import('./src/core/db.js')
      await db.putSetting({id:'other',value:'unrelated'})
      const setting=await db.getSetting('reader-style')
      setting.value.extra='unrelated'
      await db.putSetting(setting)}""")
    assert "unrelated" not in json.dumps(export(p))

    def ui(p):
        return p.evaluate(
            """()=>{const el=document.querySelector('#reader-content')
        const value=id=>document.querySelector('#set-'+id).value
        return {fontSize:+value('font-size'),lineHeight:+value('line-height'),width:+value('width'),
        theme:value('theme'),paginate:document.querySelector('#set-paginate').checked}}"""
        )

    ctx = browser.new_context()
    a = page(ctx)
    b = page(ctx)
    empty = export(a)
    assert "readerStyle" not in empty
    assert "导入完成" in restore(a, empty)
    assert "readerStyle" not in export(a)
    for bad in [
        None,
        [],
        {},
        dict(style, extra=True),
        dict(style, theme="other"),
        dict(style, paginate=1),
        dict(style, width=73),
        dict(style, fontSize=13),
        dict(style, fontSize=17.5),
        dict(style, lineHeight=1.45),
        dict(style, lineHeight=2.3),
        dict(style, lineHeight="1.8"),
    ]:
        assert "阅读偏好无效" in restore(a, dict(data, readerStyle=bad))
    assert not export(a)["books"] and "readerStyle" not in export(a)
    a.evaluate("""()=>{const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(item){
      const r=add.call(this,item)
      if(this.name==='settings')r.onsuccess=()=>this.transaction.abort()
      return r
    }}""")
    assert "中止" in restore(a, data)
    assert not export(a)["books"] and "readerStyle" not in export(a)
    a.reload()
    assert "已恢复阅读偏好" in restore(a, data)
    assert ui(a) == style
    assert a.locator("#reader-content").evaluate(
        "el=>el.dataset.theme==='dark' && el.classList.contains('paginate') && document.documentElement.style.getPropertyValue('--font-size')==='24px'"
    )
    # The second tab opened before the first import and still has default controls.
    other = dict(fontSize=14, lineHeight=1.4, width=72, theme="sepia", paginate=False)
    assert "已保留本机阅读偏好" in restore(b, dict(data, readerStyle=other))
    assert ui(b) == style and export(b)["readerStyle"] == style
    a.reload()
    a.wait_for_selector(".book")  # Shelf renders after the asynchronous loadStyle().
    assert ui(a) == style
    assert "导入完成" in restore(a, empty)
    assert export(a)["readerStyle"] == style
    c = page(browser.new_context())
    assert "已恢复阅读偏好" in restore(c, dict(empty, readerStyle=other))
    assert ui(c) == other
    browser.close()
    print("PASS")
