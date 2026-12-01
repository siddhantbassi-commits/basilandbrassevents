"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Which ids appeared since the list was first shown? The first non-null list is taken as "already there" (nothing is new
 * on arrival); after that, ids that turn up are fresh for 3.2 seconds, so a new message can announce itself.
 * Pass a memoised array (or null while loading).
 */
export function useFreshIds(ids: readonly string[] | null): ReadonlySet<string> {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!ids) return;
    if (!seen.current) { seen.current = new Set(ids); return; }
    const add = ids.filter((id) => !seen.current!.has(id));
    if (add.length === 0) return;
    add.forEach((id) => seen.current!.add(id));
    setFresh(new Set(add));
    const t = setTimeout(() => setFresh(new Set()), 3200);
    return () => clearTimeout(t);
  }, [ids]);
  return fresh;
}
