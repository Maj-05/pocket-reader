# Pocket Reader

**本地优先的离线阅读器**（PWA）。手机浏览器打开、添加到主屏幕即可当 App 用。

所有数据只存在你自己的浏览器（IndexedDB），不上传、不联网同步、不收集任何信息。本应用**不内置、不索引、不推荐任何书源或内容网站**；书源规则完全由用户自行填写，用户对自己添加的内容负责。

## 功能

- **本地导入**：EPUB（解压 + OPF 目录）与 TXT（UTF-8 / GB18030 自动识别、章节切分）
- **书架管理**：封面、搜索、阅读进度、最近阅读、删除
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
