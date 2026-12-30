import type { Domain } from '../agents/catalog'

// Small pieces of the tools each specialist works with. No sample media or invented results.
const marks = {
  studio: <>
    <rect x="5" y="10" width="23" height="6" rx="2" fill="currentColor" />
    <rect x="31" y="10" width="12" height="6" rx="2" opacity=".38" fill="currentColor" />
    <rect x="10" y="19" width="31" height="6" rx="2" opacity=".52" fill="currentColor" />
    <rect x="5" y="28" width="20" height="5" rx="2" opacity=".26" fill="currentColor" />
    <path d="M17 4h8l-4 5Z" fill="var(--fg)" /><path d="M21 8v28" stroke="var(--fg)" />
  </>,
  environment: <>
    <path d="M5 14V7h8m22 0h8v7m0 12v7h-8m-22 0H5v-7" />
    <circle cx="24" cy="20" r="11" fill="currentColor" fillOpacity=".12" />
    <path d="m31 14-5 8-9 4 5-9Z" fill="currentColor" />
    <path d="m26 22-9 4 5-9" fill="var(--surf)" />
  </>,
  assets: <>
    <g transform="rotate(-12 21 19)"><rect x="5" y="6" width="28" height="24" rx="3" fill="currentColor" opacity=".32"/></g>
    <g transform="rotate(7 28 23)"><rect x="12" y="11" width="30" height="23" rx="3" fill="var(--surf)" />
      <circle cx="21" cy="18" r="2.5" fill="currentColor" stroke="none" /><path d="m13 29 9-6 4 3 7-7 9 8v4q0 3-3 3H15q-3 0-2-5Z" fill="currentColor" fillOpacity=".36" /></g>
  </>,
  reference: <>
    <rect x="5" y="7" width="38" height="26" rx="3" fill="currentColor" fillOpacity=".12" />
    <path d="M6 12h36M6 28h36"/><path d="M10 9.5h30m-30 21h30" strokeWidth="2.5" strokeDasharray="2 5" />
    <path fill="currentColor" d="m21 16 7 4-7 4Z" />
  </>,
  workflow: <>
    <path d="M13 20h6q5 0 5-5v-1q0-4 4-4h5M18 20q6 0 6 5t5 5h4"/>
    <rect x="4" y="15" width="10" height="10" rx="3" fill="currentColor"/>
    <rect x="33" y="5" width="10" height="10" rx="3" fill="currentColor" fillOpacity=".24"/>
    <rect x="33" y="25" width="10" height="10" rx="3" fill="currentColor" fillOpacity=".36"/>
  </>,
}

export function StudioGlyph({ domain }: { domain: Domain }) {
  return <svg aria-hidden="true" viewBox="0 0 48 40" width="48" height="40" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{marks[domain]}</svg>
}
