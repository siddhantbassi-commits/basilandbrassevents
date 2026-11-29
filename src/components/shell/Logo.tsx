/** The mark: a proscenium arch over a brass chair. Hand-drawn, inline, no external files. */
export default function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path d="M3 29V13C3 6.4 8.8 2 16 2s13 4.4 13 11v16" fill="none" stroke="var(--brass)" strokeWidth="2" strokeLinecap="round" />
      <path d="M7 29V14c0-4.4 4-7.5 9-7.5s9 3.100 9 7.500v15" fill="var(--velvet)" stroke="var(--brass-bright)" strokeWidth="1" />
      <path d="M16 6.500v22.500" stroke="var(--brass-bright)" strokeWidth="0.8" opacity="0.6" />
      <rect x="2" y="28" width="28" height="2.600" rx="1.300" fill="var(--brass)" />
      <circle cx="16" cy="19" r="2.200" fill="var(--brass-bright)" />
    </svg>
  );
}
