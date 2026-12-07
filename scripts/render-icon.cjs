// 앱 아이콘 렌더링 (whencode scripts/render-icon.cjs를 줄여 가져왔다). 실행: npm run icon
//   build/icon.svg → build/icon.png (1024, 설치 파일용. electron-builder가 ico·icns로 바꾼다)
//                  → resources/icon.png (1024, 창·Dock 아이콘)
//                  → resources/tray/tray.png·@1.25x·@1.5x·@2x (16·20·24·32, Windows·Linux 트레이: 여백 없이 틀이 칸을 채우게 잘라서)
//                  → resources/tray/trayTemplate.png·@2x (16·32, macOS 메뉴 막대: 틀 없이 기호만 검정, 템플릿)
//                  → build/icon-preview.png (크기별·밝은/어두운 바탕 미리보기)
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

const root = join(__dirname, '..')

async function capture(win, html, width, height) {
  const tmp = join(app.getPath('temp'), `whenterminal-icon-${width}x${height}.html`)
  writeFileSync(tmp, html)
  await win.loadFile(tmp)
  await win.webContents.executeJavaScript('Promise.all([...document.images].map((i) => i.decode())).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))')
  return win.webContents.capturePage({ x: 0, y: 0, width, height })
}

async function renderSvg(win, svg, size) {
  const img = await capture(
    win,
    `<!doctype html><html><head><style>html,body{margin:0;background:transparent;width:1024px;height:1024px;overflow:hidden}svg{display:block;width:1024px;height:1024px}</style></head><body>${svg}</body></html>`,
    1024,
    1024,
  )
  return img.resize({ width: size, height: size, quality: 'best' }).toPNG()
}

const withViewBox = (svg, box) => svg.replace(/viewBox="[^"]*"/, `viewBox="${box}"`)

/** 트레이: 틀이 칸을 가득 채우게 (아이콘을 그냥 줄이면 둘레 여백까지 줄어 16px에서 흐리다) */
const traySvg = (svg) => withViewBox(svg, '100 100 824 824')

/** macOS 템플릿: 틀을 빼고 기호(⌄·_)만 검정으로, 기호가 칸을 채우게. 기호는 x 226~800, y 354~712 → 가운데 (513, 533) */
function templateSvg(svg) {
  const glyph = svg
    .split('\n')
    .filter((l) => /<path|<rect x="600"/.test(l))
    .map((l) => l.replace(/(stroke|fill)="#[0-9A-Fa-f]{6}"/g, '$1="#000"'))
    .join('\n')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="213 233 600 600">\n${glyph}\n</svg>`
}

const TRAY_SIZES = [
  ['', 16],
  ['@1.25x', 20],
  ['@1.5x', 24],
  ['@2x', 32],
]

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, backgroundColor: '#00000000', webPreferences: { offscreen: true } })
  const svg = readFileSync(join(root, 'build/icon.svg'), 'utf8')

  const png = await renderSvg(win, svg, 1024)
  mkdirSync(join(root, 'resources/tray'), { recursive: true })
  writeFileSync(join(root, 'build/icon.png'), png)
  writeFileSync(join(root, 'resources/icon.png'), png)
  console.log('icon.png 1024')

  for (const [suffix, size] of TRAY_SIZES) writeFileSync(join(root, 'resources/tray', `tray${suffix}.png`), await renderSvg(win, traySvg(svg), size))
  console.log(`tray/tray.png ${TRAY_SIZES.map(([, n]) => n).join('·')}`)
  const tpl = templateSvg(svg)
  writeFileSync(join(root, 'resources/tray/trayTemplate.png'), await renderSvg(win, tpl, 16))
  writeFileSync(join(root, 'resources/tray/trayTemplate@2x.png'), await renderSvg(win, tpl, 32))
  console.log('tray/trayTemplate.png 16·32')

  const src = pathToFileURL(join(root, 'build/icon.png')).href
  const tray = pathToFileURL(join(root, 'resources/tray/tray@2x.png')).href
  const tplSrc = pathToFileURL(join(root, 'resources/tray/trayTemplate@2x.png')).href
  const sizes = [128, 64, 32, 16]
  const half = (bg, fg) =>
    `<div class="half" style="background:${bg};color:${fg}">${sizes.map((s) => `<div class="cell"><img src="${src}" width="${s}" height="${s}"><span>${s}</span></div>`).join('')}<div class="cell"><img src="${tray}" width="16" height="16"><span>tray</span></div><div class="cell"><img src="${tplSrc}" width="16" height="16" style="${bg === '#12161c' ? 'filter:invert(1)' : ''}"><span>mac</span></div></div>`
  const width = 1200
  const height = 200
  const sheet = new BrowserWindow({ width, height, show: false, webPreferences: { offscreen: true } })
  const shot = await capture(
    sheet,
    `<!doctype html><html><head><style>
      body{margin:0;width:${width}px;height:${height}px;display:flex;font:500 12px/1 'Segoe UI',sans-serif}
      .half{flex:1;display:flex;align-items:flex-end;gap:24px;padding:0 24px 22px}
      .cell{display:flex;flex-direction:column;align-items:center;gap:8px}
    </style></head><body>${half('#e8ecf0', '#4f5865')}${half('#12161c', '#98a2af')}</body></html>`,
    width,
    height,
  )
  writeFileSync(join(root, 'build/icon-preview.png'), shot.toPNG())
  console.log('icon-preview.png')
  app.quit()
})
