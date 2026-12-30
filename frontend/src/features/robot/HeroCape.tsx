import './hero-cape.css'

/** 同一个 72×72 坐标系。软布在球后，领口压在球面前。 */
export function HeroCape({ front = false }: { front?: boolean }) {
  return (
    <svg className="fm-hero-cape size-full" data-front={front} viewBox="0 0 72 72" aria-hidden="true">
      {front ? <>
        <path fill="var(--cape-dark)" d="M3 49Q38 74 68 49C69 59 54 74 34 73C19 72 5 64 3 49Z" />
        <path d="M4 48C21 64 53 65 68 49Q69 55 61 61C45 73 16 70 5 56Z" />
        <path fill="var(--cape-light)" d="M14 57Q37 68 63 54Q42 70 14 57Z" />
        <circle cx="51" cy="63" r="4.8" fill="var(--cape-dark)" />
        <circle cx="51" cy="62" r="3.8" fill="color-mix(in oklch, var(--fm-studio-ochre) 48%, var(--fm-caption-ink))" />
        <path d="m50 60 3 2-3 2Z" fill="var(--cape-dark)" />
      </> : <g className="fm-cape-tail">
        <path fill="var(--cape-dark)" d="M21 58C-10 48-8 81-49 66Q-39 56-42 47L6 43Z" />
        <path className="fm-cape-silk" d="M12 48C-13 24-25 45-56 26C-57 47-31 52-49 66C-24 67-12 43 13 60Z" />
        <path fill="var(--cape-light)" d="M7 46C-13 31-29 44-47 34C-29 49-11 33 7 46Z" />
        <path fill="var(--cape-shade)" d="M11 54C-9 38-20 60-39 55C-23 65-8 43 11 54Z" />
      </g>}
    </svg>
  )
}
