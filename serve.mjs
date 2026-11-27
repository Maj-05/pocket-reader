// 本地预览用静态服务器（开发辅助，不属于应用本身）
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, extname, normalize } from 'node:path'

const root = process.cwd()
const port = Number(process.argv[2] || 8793)
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.epub': 'application/epub+zip', '.txt': 'text/plain; charset=utf-8'
}

http.createServer(async (req, res) => {
  try {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    let p = normalize(join(root, u === '/' ? 'index.html' : u))
    if (!p.startsWith(root)) { res.writeHead(403).end(); return }
    const buf = await readFile(p)
    res.writeHead(200, { 'Content-Type': MIME[extname(p)] || 'application/octet-stream' })
    res.end(buf)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('404')
  }
}).listen(port, () => console.log(`serving ${root} on http://127.0.0.1:${port}`))
