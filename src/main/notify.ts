import { Notification, type BrowserWindow } from 'electron'

/**
 * 오래 돈 명령이 끝났을 때의 OS 알림. 누르면 창을 열고 그 탭으로 옮긴다.
 * 앱을 보고 있으면 보내지 않고, 같은 탭의 알림은 새 것으로 바꾼다 (쌓이지 않게)
 */
export class Notifier {
  private shown = new Map<string, Notification>()

  constructor(
    private readonly getWin: () => BrowserWindow | null,
    private readonly enabled: () => boolean,
    private readonly open: (tabId: string) => void,
  ) {}

  commandDone(tabId: string, title: string, body: string): void {
    const win = this.getWin()
    if (!this.enabled() || !Notification.isSupported()) return
    if (win && win.isVisible() && win.isFocused()) return
    this.shown.get(tabId)?.close()
    const n = new Notification({ title, body, silent: false })
    n.on('click', () => {
      this.shown.delete(tabId)
      this.open(tabId)
    })
    n.on('close', () => {
      if (this.shown.get(tabId) === n) this.shown.delete(tabId)
    })
    this.shown.set(tabId, n)
    n.show()
  }
}
