import { useRef } from 'react'
import { SOFT, useGlide } from './motion'

/** 칸 고르기 (OS 기본 <select> 대신). 고른 칸의 알약이 옆으로 미끄러진다 (whendesk 탭 알약과 같은 길이·곡선) */
export function Seg<T extends string>({ value, options, onChange, size, label }: {
  value: T
  options: { id: T; label: string }[]
  onChange: (v: T) => void
  size?: 'sm'
  label?: string
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useGlide(ref, value, 'button.on', { duration: 260, easing: SOFT })
  return (
    <div className={`seg ${size ?? ''}`} role="radiogroup" aria-label={label} ref={ref}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} className={o.id === value ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
