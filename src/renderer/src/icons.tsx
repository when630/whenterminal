// 선 아이콘 (lucide 꼴, 24 격자). 글자색을 따른다

type P = { className?: string }
const svg = (children: React.ReactNode) =>
  function Icon({ className = 'ico' }: P): React.JSX.Element {
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
        {children}
      </svg>
    )
  }

export const TerminalIcon = svg(
  <>
    <polyline points="4 17 10 11 4 5" />
    <line x1="12" y1="19" x2="20" y2="19" />
  </>,
)
export const PlusIcon = svg(<path d="M12 5v14M5 12h14" />)
export const XIcon = svg(<path d="M18 6 6 18M6 6l12 12" />)
export const ChevronDown = svg(<path d="m6 9 6 6 6-6" />)
export const ChevronUp = svg(<path d="m18 15-6-6-6 6" />)
export const BranchIcon = svg(
  <>
    <line x1="6" y1="3" x2="6" y2="15" />
    <circle cx="18" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <path d="M18 9a9 9 0 0 1-9 9" />
  </>,
)
export const SearchIcon = svg(
  <>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </>,
)
export const SettingsIcon = svg(<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />)
export const SidebarIcon = svg(
  <>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M9 3v18" />
  </>,
)
/** 일반 창으로 (창 모양) */
export const WindowIcon = svg(
  <>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M3 9h18" />
  </>,
)
/** 드롭다운으로 (위에 붙은 판) */
export const DropdownIcon = svg(
  <>
    <path d="M3 3h18" />
    <rect x="5" y="3" width="14" height="11" rx="2" />
  </>,
)
export const FolderIcon = svg(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />)
export const HomeIcon = svg(
  <>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V21h14V9.5" />
  </>,
)
export const PaletteIcon = svg(<path d="M4 6h16M4 12h10M4 18h7" />)

/** 앱 표시: 먹색 틀 + 안개색 $ + 라임 _ (build/icon.svg와 같은 모양) */
export function BrandMark({ size = 22 }: { size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="100 100 824 824" aria-hidden="true">
      <rect x="100" y="100" width="824" height="824" rx="185" fill="#151A21" />
      <path d="M548 372C520 337 472 322 422 322C352 322 304 360 304 416C304 474 354 494 422 510C494 527 546 550 546 610C546 670 492 702 422 702C362 702 316 680 290 645M422 262V762" fill="none" stroke="#E8ECF0" strokeWidth="80" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="610" y="640" width="200" height="72" rx="36" fill="#C6EE3A" />
    </svg>
  )
}
