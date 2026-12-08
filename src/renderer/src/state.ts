import { useEffect, useState } from 'react'
import { DEFAULT_SETTINGS, effectiveKeymap, type Keymap, type Settings } from '@shared/keymap'
import type { AppInfo, AppState, ServiceState, UpdateState, WindowMode } from '@shared/types'

// 메인이 들고 있는 상태(프로젝트·탭·설정·창 모양)를 렌더러에서 구독한다. 바꾸기는 모두 window.api로 메인에 보내고 바뀐 값을 받는다

export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    void window.api.getState().then(setState)
    return window.api.onState(setState)
  }, [])
  return state
}

export function useSettings(): Settings {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS)
  useEffect(() => {
    void window.api.getSettings().then(setS)
    return window.api.onSettings(setS)
  }, [])
  return s
}

export function useKeymap(s: Settings): Keymap {
  return effectiveKeymap(s.keymap)
}

export function useMode(): WindowMode {
  const [mode, setMode] = useState<WindowMode>('dropdown')
  useEffect(() => {
    void window.api.windowMode().then(setMode)
    return window.api.onMode((m, tuck) => {
      setMode(m)
      // 드롭다운 위쪽이 화면 바깥에 들어간 만큼 비운다 (.app.dropdown padding-top). 테마 감시(html style)와 겹치지 않게 body에
      document.body.style.setProperty('--dd-tuck', `${tuck ?? 0}px`)
    })
  }, [])
  return mode
}

export function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => void window.api.appInfo().then(setInfo), [])
  return info
}

/** 서비스 상태 (id별). 정의에 없는(아직 한 번도 안 띄운) 서비스는 없을 수 있다 → stopped로 본다 */
export function useServiceStates(): Record<string, ServiceState> {
  const [map, setMap] = useState<Record<string, ServiceState>>({})
  useEffect(() => {
    void window.api.serviceStates().then((list) => setMap((m) => ({ ...Object.fromEntries(list.map((s) => [s.id, s])), ...m })))
    return window.api.onServiceState((s) => setMap((m) => ({ ...m, [s.id]: s })))
  }, [])
  return map
}

export function useUpdate(): UpdateState | null {
  const [u, setU] = useState<UpdateState | null>(null)
  useEffect(() => {
    void window.api.updateState().then(setU)
    return window.api.onUpdate(setU)
  }, [])
  return u
}

/** 설정의 테마를 :root[data-theme]에 (System이면 OS 밝게·어둡게를 따라간다) */
export function useTheme(s: Settings): void {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const paint = (): void => {
      const theme = s.theme === 'system' ? (mq.matches ? 'fog-dark' : 'fog') : s.theme
      document.documentElement.dataset.theme = theme
      // 강조색: lime은 기본이라 속성을 뗀다
      if (s.accent && s.accent !== 'lime') document.documentElement.dataset.accent = s.accent
      else delete document.documentElement.dataset.accent
    }
    paint()
    mq.addEventListener('change', paint)
    return () => mq.removeEventListener('change', paint)
  }, [s.theme, s.accent])
}
