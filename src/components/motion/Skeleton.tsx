import type { CSSProperties } from "react";

/** A shimmering placeholder block. Decorative: wrap a group in <SkeletonGroup> so assistive tech hears one "Loading". */
export function Skeleton({ w = "100%", h = 16, r = 6, style }: { w?: number | string; h?: number | string; r?: number | string; style?: CSSProperties }) {
  return <span className="cc-skel" aria-hidden="true" style={{ width: w, height: h, borderRadius: r, ...style }} />;
}

export function SkeletonGroup({ label = "Loading", children, className }: { label?: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Cards that match the Season list, so the swap to real content does not move anything. */
export function SkeletonCards({ n = 3, label = "Loading" }: { n?: number; label?: string }) {
  return (
    <SkeletonGroup label={label} className="cx-grid cx-grid--2">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="cx-panel" style={{ minHeight: 188, display: "grid", gap: 12, alignContent: "start" }}>
          <Skeleton w="62%" h={26} r={8} />
          <Skeleton w="28%" h={14} />
          <Skeleton w="100%" h={12} r={999} style={{ marginTop: 10 }} />
          <Skeleton w="78%" h={14} />
          <Skeleton w="34%" h={36} r={999} />
        </div>
      ))}
    </SkeletonGroup>
  );
}

export function SkeletonRows({ n = 5, label = "Loading" }: { n?: number; label?: string }) {
  return (
    <SkeletonGroup label={label} className="cx-mail">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="cx-mailitem" style={{ padding: "var(--s3) var(--s4)", display: "grid", gap: 8 }}>
          <Skeleton w={`${58 + ((i * 13) % 30)}%`} h={16} />
          <Skeleton w="40%" h={12} />
        </div>
      ))}
    </SkeletonGroup>
  );
}
