import { Notification, type BrowserWindow } from 'electron'

/**
 * OS 알림: 오래 돈 명령이 끝남·서비스 오류·서비스 CRASHED. 누르면 창을 열고 그 탭으로 옮긴다.
 * 앱을 보고 있으면 보내지 않고, 같은 대상의 알림은 새 것으로 바꾼다 (쌓이지 않게)
 */
export class Notifier {
  private shown = new Map<string, Notification>()

  constructor(private readonly getWin: () => BrowserWindow | null) {}

  show(key: string, title: string, body: string, onClick: () => void): void {
    const win = this.getWin()
    if (!Notification.isSupported()) return
    if (win && win.isVisible() && win.isFocused()) return
    this.shown.get(key)?.close()
    const n = new Notification({ title, body, silent: false })
    n.on('click', () => {
      this.shown.delete(key)
      onClick()
    })
    n.on('close', () => {
      if (this.shown.get(key) === n) this.shown.delete(key)
    })
    this.shown.set(key, n)
    n.show()
  }
}
