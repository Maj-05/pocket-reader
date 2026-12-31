# Pocket Reader

**本地优先的离线阅读器**（PWA）。手机浏览器打开、添加到主屏幕即可当 App 用。

所有数据只存在你自己的浏览器（IndexedDB），不上传、不联网同步、不收集任何信息。本应用**不内置、不索引、不推荐任何书源或内容网站**；书源规则完全由用户自行填写，用户对自己添加的内容负责。

## 功能

- **本地导入**：EPUB（解压 + OPF 目录）与 TXT（UTF-8 / GB18030 自动识别、章节切分）
- **书架管理**：封面、搜索、阅读进度、最近阅读、删除
- **书内搜索** 在阅读页输入关键词并按回车或点「搜索」。只查当前书正文，英文不区分大小写，按字面匹配符号。按顺序最多显示 30 个匹配章节及各章首处摘录。点结果会滚动到该章首处匹配文字并高亮。若无法对应正文位置，则打开该章。点「退出定位」清除高亮并留在当前位置。进度仍按章节保存。关闭后清空查询，不写入备份或发送到网络。
- **阅读器**：字号/行距/宽度/主题（纸张/米黄/夜间）、分页模式、进度记忆
- **目录与书签**：章节跳转、段落书签、本地保存
- **书源规则引擎**：按自定义 JSON 规则解析内容，规则由用户自行添加
- **OPDS**：连接合法的 OPDS 数字图书馆（很多公共图书馆使用该标准），下载 EPUB 加入书架
- **数据管理**：书架与规则可导出/导入 JSON，离线可用（Service Worker）

## 运行

纯静态站，无需构建。用任意静态服务器托管本目录：

```bash
# 方式一：Python
python -m http.server 8080

# 方式二：Node（npx serve）
npx serve .
```

浏览器打开 `http://localhost:8080/`。手机上用同一局域网访问你的电脑 IP，或部署到任意静态托管（GitHub Pages / Netlify / Cloudflare Pages），再「添加到主屏幕」。

> EPUB 解压依赖浏览器的 `DecompressionStream('deflate-raw')`，需较新的 Chrome / Edge / Safari 16.4+。

## 书源规则格式

```json
{
  "id": "my-source",
  "name": "我的规则",
  "searchUrl": "https://example.org/search?q={key}",
  "searchList": ".result-item",
  "searchTitle": "h3 a",
  "searchLink": "h3 a:attr(href)",
  "searchCover": "img:attr(src)",
  "catalogList": ".chapter-list a",
  "catalogLink": ":attr(href)",
  "catalogTitle": "span",
  "chapterContent": ".article-content",
  "chapterTitle": "h1"
}
```

- `searchUrl` 必须含 `{key}` 占位符
- 选择器为标准 CSS
- `css:attr(name)` 取元素属性
- `css|regex:表达式` 做文本后处理（有捕获组取第一个）

在「书源」页面填写、保存、测试。本应用只提供解析框架，不提供任何规则内容。

## 目录结构

```
pocket-reader/
├── index.html          界面
├── manifest.webmanifest PWA 配置
├── sw.js               离线缓存
├── icons/              图标
└── src/
    ├── app.js          主逻辑
    ├── styles/app.css  样式
    └── core/
        ├── db.js       IndexedDB 持久化
        ├── epub.js     EPUB 解析
        ├── txt.js      TXT 解析与章节切分
        ├── source-engine.js  书源规则引擎
        └── opds.js     OPDS 解析
```

## 许可

MIT

### EPUB 图片与离线备份

从 v0.1.1 起，新导入的 EPUB 会把可解码的本地封面和正文图片保存在书籍记录里。离线重开或迁移 JSON 时无需原文件，含图备份会占用更多空间。旧书架和旧备份仍可读取。若旧图片的临时地址已失效，请重新导入原 EPUB。新导入的副本有独立 ID，原书的书签和进度仍在原记录中。

在本机运行 `python -m http.server 8876 -b 127.0.0.1`，另开终端运行 `python tests/epub_images.py` 和 `python tests/backup_browser.py` 可执行离线回归测试。需要 Python Playwright 和 Chromium。

### 离线缓存范围

从 v0.1.2 起，Service Worker 按注册路径分别预缓存应用外壳。书源、OPDS、带查询参数的请求和其他路径的内容不会写入新版应用缓存。旧版共享缓存可能仍被其他路径使用，因此新版会忽略它并保留其内容。此变更不拆分同源 IndexedDB 书架。更新时请联网打开各部署一次，待安装完成后再离线使用。

在含有 v0.1.1 标签的 Git 工作区运行 `python tests/scope_browser.py` 可验证双路径升级和离线重载。脚本会在本机临时端口启动静态服务器。

### 旧书架与章节显示

从 v0.1.3 起，阅读器打开旧书时只重建正文文字、标题、段落、换行和本地图片，不加载外部封面或正文图片。显示时会忽略不支持的标签和属性，原章节保留在本机。导入 JSON 仍会拒绝不合规的备份。启动上文的本地静态服务器后，运行 `python tests/reader_browser.py` 可检查旧书架和备份恢复。

### 跨标签页删除

从 v0.1.4 起，确认删除一本书时会一并删除该书的书签。两项操作在同一事务中完成，失败时一起回滚。不会批量清理历史孤立书签。另一标签页若仍停留在已删除的书上，下次翻章或收藏时会提示并返回书架。升级后请刷新所有已打开的阅读器标签页，使新逻辑生效。

启动上文的本地静态服务器后，运行 `python tests/delete_browser.py` 可验证离线双标签页删除、回滚和旧备份恢复。

### 迁移阅读偏好

从 v0.1.5 起，版本 1 的 JSON 备份可包含可选字段 `readerStyle`。仅导出已保存的字号、行距、宽度、主题和分页开关，不包含其他设置。导入旧备份时偏好保持原样。若本机已有阅读偏好，会保留本机设置并提示。若没有，偏好随书架一起写入，成功后立即应用。偏好不符合控件范围或格式时，整份备份不会写入。

启动上文的本地静态服务器后，运行 `python tests/style_browser.py` 可验证偏好迁移、跨标签页冲突和事务回滚。

### 书内搜索测试

运行 `node --test tests/*.test.mjs` 检查匹配和结果上限。启动上文的本地静态服务器后，运行 `python tests/search_browser.py` 验证窄屏离线搜索、章节跳转、切书、跨标签页删除和旧备份。搜索模块随应用外壳预缓存，外壳共 15 项。

运行 `python tests/location_browser.py` 可在 320、390 和 1440 像素宽的 Chromium 视口检查长章节首处定位、分页、跨行高亮、退出和无法对应正文时的回退。
