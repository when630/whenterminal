import { useLayoutEffect, useRef, useState } from 'react'

/*
 * 움직임 (when 시리즈의 말투, whencode ui/motion·whendesk glide.js·whencommand panel에서 가져옴).
 * - 펼침·자리 옮김은 빠르게 출발해 부드럽게 서는 EASE, 사라짐은 SOFT로 열 때보다 짧게
 * - 움직이는 것은 transform·opacity뿐. 한 번 재고(offset·getBoundingClientRect) Web Animations로 한 번 돌린다
 * - 애니메이션은 끝 상태를 남기지 않는다(fill none). 멈추거나 취소돼도 요소는 원래 CSS 모양 그대로
 * - 움직임 줄이기(prefers-reduced-motion)면 아무것도 돌리지 않는다 (CSS 쪽은 base.css가 1ms로)
 * 곡선·길이는 tokens.css의 --ease-*·--t-*와 같은 값 (easing에는 var()를 쓸 수 없어 두 곳에 둔다)
 */

export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'
export const SOFT = 'cubic-bezier(0.4, 0, 0.2, 1)'

export const DUR = {
  fast: 120,
  fade: 200,
  out: 160,
  in: 240,
  move: 260,
} as const

/** 고른 줄 글라이드: 반복 키(30Hz)마다 이어지므로 나타남보다 짧게 */
export const GLIDE_MS = 170

const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

export function motionOn(): boolean {
  return !reduced?.matches
}

/**
 * el.animate + 안전망: 길이가 지나도 끝나지 않으면(숨은 창은 그림이 멈춰 애니메이션이 첫 장면에 선다) finish()로 끝낸다.
 * 움직임이 꺼져 있으면 null
 */
export function play(el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
  if (!motionOn() || typeof el.animate !== 'function') return null
  const anim = el.animate(keyframes, options)
  const total = Number(options.duration ?? 0) + Number(options.delay ?? 0)
  const t = window.setTimeout(() => {
    if (anim.playState === 'running' || anim.playState === 'paused') {
      try {
        anim.finish()
      } catch {
        anim.cancel()
      }
    }
  }, total + 120)
  const clear = (): void => window.clearTimeout(t)
  anim.finished.then(clear, clear)
  return anim
}

// ── 글라이드: 고른 표시(바탕 면)가 이전 줄에서 새 줄로 미끄러진다 ──
// 목록 안에 면 하나를 깔고(z-index -1) 새 줄의 바탕·그림자·둥글기를 복사한 뒤, 이전 자리에서 새 자리로 transform 하나로 옮긴다.
// 그동안 새 줄 자신의 표시는 지우고(.glide-hide), 도착하면 면을 지우고 되돌린다(.glide-snap으로 그 한 프레임만 transition 끔).
// 끝 상태는 늘 줄 자신의 CSS라 움직임이 끊겨도 어긋나지 않는다

type Spot = { x: number; y: number; w: number; h: number }

function spotIn(el: HTMLElement, list: HTMLElement): Spot | null {
  let x = 0
  let y = 0
  let n: HTMLElement | null = el
  while (n && n !== list) {
    x += n.offsetLeft
    y += n.offsetTop
    n = n.offsetParent as HTMLElement | null
  }
  return n === list && el.offsetWidth > 0 ? { x, y, w: el.offsetWidth, h: el.offsetHeight } : null
}

/**
 * key가 바뀔 때마다(고른 줄이 바뀔 때) selector로 찾은 줄로 면을 미끄러뜨린다.
 * group이 바뀌면(다른 프로젝트의 탭 줄 등) 미끄러지지 않고 그 자리에서 새로 시작한다
 */
export function useGlide(listRef: React.RefObject<HTMLElement | null>, key: unknown, selector: string, opts: { duration?: number; easing?: string; group?: string } = {}): void {
  const { duration = GLIDE_MS, easing = EASE, group = '' } = opts
  const prev = useRef<{ row: HTMLElement; spot: Spot; group: string } | null>(null)
  const cur = useRef<{ el: HTMLElement; anim: Animation; row: HTMLElement } | null>(null)
  const land = (): void => {
    const g = cur.current
    if (!g) return
    cur.current = null
    g.anim.cancel()
    g.el.remove()
    g.row.classList.add('glide-snap')
    g.row.classList.remove('glide-hide')
    requestAnimationFrame(() => g.row.classList.remove('glide-snap'))
  }
  useLayoutEffect(() => () => land(), [])
  useLayoutEffect(() => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(selector)
    if (!list || !row) {
      prev.current = null
      return
    }
    if (!list.classList.contains('glide-host')) {
      list.classList.add('glide-host')
      // fixed·absolute인 목록을 relative로 덮으면 자리가 틀어진다 (whendesk 0.3.35)
      if (getComputedStyle(list).position === 'static') list.style.position = 'relative'
    }
    const to = spotIn(row, list)
    if (!to) return
    let from: Spot | null | undefined = prev.current && prev.current.row !== row && prev.current.group === group ? prev.current.spot : null
    // 움직이는 중이면 면의 지금 자리에서 다시 출발한다 (연달아 누를 때)
    if (cur.current) {
      const g = cur.current.el.getBoundingClientRect()
      const l = list.getBoundingClientRect()
      from = { x: g.left - l.left - list.clientLeft + list.scrollLeft, y: g.top - l.top - list.clientTop + list.scrollTop, w: g.width, h: g.height }
    }
    prev.current = { row, spot: to, group }
    const far = from && (Math.abs(from.y - to.y) > list.clientHeight * 1.5 || Math.abs(from.x - to.x) > Math.max(list.clientWidth, 1) * 1.5)
    if (!from || !motionOn() || cur.current?.row === row || far) {
      if (cur.current && cur.current.row !== row) land()
      return
    }
    land()
    const cs = getComputedStyle(row)
    const el = document.createElement('div')
    el.className = 'motion-glide'
    el.setAttribute('aria-hidden', 'true')
    Object.assign(el.style, { width: `${to.w}px`, height: `${to.h}px`, background: cs.backgroundColor, boxShadow: cs.boxShadow, borderRadius: cs.borderRadius })
    list.append(el)
    row.classList.add('glide-hide')
    const anim = el.animate(
      [
        { transform: `translate(${from.x}px, ${from.y}px) scale(${from.w / Math.max(1, to.w)}, ${from.h / Math.max(1, to.h)})` },
        { transform: `translate(${to.x}px, ${to.y}px)` },
      ],
      { duration, easing, fill: 'forwards' },
    )
    cur.current = { el, anim, row }
    anim.finished.then(
      () => {
        if (cur.current?.anim === anim) land()
      },
      () => {},
    )
  }, [listRef, key, selector, group]) // eslint-disable-line react-hooks/exhaustive-deps
}

// ── FLIP: 목록의 순서가 바뀌면 같은 줄은 이전 자리에서 새 자리로 미끄러지고, 새 줄은 위에서 4px 내려오며 나타난다 ──
// 줄은 data-flip="키". 순서(signature)가 바뀐 렌더에서만 잰다: 렌더 중(그리기 전)에 한 번, 그린 뒤 한 번. 모두 잰 뒤에 움직인다

const MAX_ROWS = 300

function measure(list: HTMLElement): Map<string, DOMRect> {
  const map = new Map<string, DOMRect>()
  const rows = list.querySelectorAll<HTMLElement>('[data-flip]')
  if (rows.length > MAX_ROWS) return map
  for (const el of rows) {
    const k = el.dataset.flip
    if (k && !map.has(k)) map.set(k, el.getBoundingClientRect())
  }
  return map
}

/** group이 바뀐 렌더(다른 프로젝트로 옮김 등)는 움직이지 않는다: 줄이 모두 '새 줄'이 되어 한꺼번에 내려오는 것을 막는다 */
export function useFlip(listRef: React.RefObject<HTMLElement | null>, signature: string, group = ''): void {
  const last = useRef(signature)
  const lastGroup = useRef(group)
  const before = useRef<Map<string, DOMRect> | null>(null)
  if (last.current !== signature || lastGroup.current !== group) {
    const same = lastGroup.current === group
    last.current = signature
    lastGroup.current = group
    before.current = same && listRef.current && motionOn() ? measure(listRef.current) : null
  }
  useLayoutEffect(() => {
    const was = before.current
    before.current = null
    const list = listRef.current
    if (!was?.size || !list) return
    const rows = list.querySelectorAll<HTMLElement>('[data-flip]')
    if (rows.length > MAX_ROWS) return
    const seen = new Set<string>()
    const moves: [HTMLElement, { dx: number; dy: number } | null][] = []
    for (const el of rows) {
      const k = el.dataset.flip
      if (!k || seen.has(k)) continue
      seen.add(k)
      const r = was.get(k)
      if (!r) moves.push([el, null])
      else {
        const now = el.getBoundingClientRect()
        moves.push([el, { dx: r.left - now.left, dy: r.top - now.top }])
      }
    }
    for (const [el, d] of moves) {
      if (d === null) play(el, [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: DUR.in, easing: EASE })
      else if (Math.abs(d.dx) > 0.5 || Math.abs(d.dy) > 0.5) play(el, [{ transform: `translate(${d.dx}px, ${d.dy}px)` }, { transform: 'none' }], { duration: DUR.move, easing: EASE })
    }
  }, [listRef, signature])
}

// ── 사라짐: 값이 없어져도 마지막 값을 잠시 붙잡아 두고 leaving 표시로 나가는 움직임을 보인다 (whenchat usePresence) ──
// 나가는 동안의 요소는 .leaving (CSS: pointer-events none, 퇴장 keyframe). 움직임이 꺼져 있으면 바로 지운다

/**
 * gen: 열릴 때마다(값이 없다가 생길 때) 1씩 는다. key로 쓰면 사라지는 중에 다시 열어도 새로 그린다
 * (그대로 다시 쓰면 지난번에 친 글자·포커스가 남는다)
 */
export function usePresence<T>(value: T | null | undefined | false, ms: number = DUR.out): { item: T | null; leaving: boolean; gen: number } {
  const gen = useRef(0)
  const had = useRef(false)
  if (value && !had.current) gen.current++
  had.current = !!value
  const [kept, setKept] = useState<{ item: T | null; leaving: boolean }>({ item: value || null, leaving: false })
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useLayoutEffect(() => {
    clearTimeout(timer.current)
    if (value) {
      setKept({ item: value, leaving: false })
      return
    }
    if (!motionOn()) {
      setKept({ item: null, leaving: false })
      return
    }
    setKept((k) => (k.item ? { item: k.item, leaving: true } : k))
    timer.current = setTimeout(() => setKept({ item: null, leaving: false }), ms)
  }, [value, ms])
  useLayoutEffect(() => () => clearTimeout(timer.current), [])
  // 값이 막 생긴 렌더에서도 바로 보이게 (effect 전 한 프레임 비지 않게)
  if (value && kept.item !== value) return { item: value, leaving: false, gen: gen.current }
  return { ...kept, gen: gen.current }
}
