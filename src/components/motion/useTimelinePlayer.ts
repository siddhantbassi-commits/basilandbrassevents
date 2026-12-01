"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefCallback } from "react";
import { chapterAt, sceneEnd, Timeline, type Scene } from "./timeline";
import { useReducedMotionPref } from "./hooks";

export interface Chapter { id: string; at: number; end: number; title: string; text: string }

/**
 * Drives a Timeline with requestAnimationFrame. Starts by itself the first time the diagram is on screen (never with reduced
 * motion, which gets a settled still frame and step buttons), pauses when it scrolls away or the tab is hidden, and supports
 * play / pause / replay / step / scrub. The scene must stay the same object for the life of the component (remount on change).
 * React state changes only on play-state and chapter changes, never per frame.
 */
export function useTimelinePlayer(scene: Scene, chapters: readonly Chapter[], opts: { autoplay?: boolean } = {}) {
  const reduced = useReducedMotionPref();
  const duration = useMemo(() => sceneEnd(scene), [scene]);
  const tl = useMemo(() => new Timeline(scene), [scene]);
  const starts = useMemo(() => chapters.map((c) => c.at), [chapters]);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [chapter, setChapter] = useState(0);
  const [atStart, setAtStart] = useState(true);
  const atStartRef = useRef(true);
  const t = useRef(0);
  const raf = useRef(0);
  const last = useRef(0);
  const run = useRef(false);
  const chapterRef = useRef(0);
  const scrub = useRef<HTMLInputElement | null>(null);
  const container = useRef<HTMLElement | null>(null);
  const autoplay = opts.autoplay ?? true;
  const viewPaused = useRef(false);
  const started = useRef(false);

  const apply = useCallback((time: number) => {
    t.current = time;
    tl.seek(time);
    const ci = chapterAt(starts, time);
    if (ci !== chapterRef.current) { chapterRef.current = ci; setChapter(ci); }
    if (scrub.current) scrub.current.value = String(Math.round(time));
    const s0 = time < 1;
    if (s0 !== atStartRef.current) { atStartRef.current = s0; setAtStart(s0); }
  }, [tl, starts]);

  const stop = useCallback(() => {
    run.current = false;
    cancelAnimationFrame(raf.current);
    setPlaying(false);
  }, []);

  const tick = useCallback((now: number) => {
    if (!run.current) return;
    const dt = Math.min(64, now - last.current);
    last.current = now;
    const next = t.current + dt;
    if (next >= duration) {
      apply(duration);
      run.current = false;
      setPlaying(false);
      setEnded(true);
      return;
    }
    apply(next);
    raf.current = requestAnimationFrame(tick);
  }, [apply, duration]);

  const play = useCallback(() => {
    if (run.current) return;
    if (t.current >= duration - 1) { apply(0); setEnded(false); }
    setEnded(false);
    run.current = true;
    viewPaused.current = false;
    setPlaying(true);
    last.current = performance.now();
    raf.current = requestAnimationFrame(tick);
  }, [apply, duration, tick]);

  const pause = useCallback(() => { viewPaused.current = false; stop(); }, [stop]);
  const toggle = useCallback(() => (run.current ? pause() : play()), [pause, play]);
  const replay = useCallback(() => { stop(); apply(0); setEnded(false); if (!reduced) play(); }, [stop, apply, play, reduced]);
  const seek = useCallback((time: number) => { stop(); apply(Math.max(0, Math.min(duration, time))); setEnded(time >= duration); }, [stop, apply, duration]);
  /** Jump to the settled state of the next (or previous) chapter. */
  const step = useCallback((dir: 1 | -1) => {
    stop();
    const cur = chapterAt(starts, t.current);
    const settledNow = t.current >= chapters[cur]!.end - 1;
    let target = dir === 1 ? (settledNow ? cur + 1 : cur) : cur - 1;
    target = Math.max(0, Math.min(chapters.length - 1, target));
    if (dir === -1 && target < 0) target = 0;
    const to = dir === -1 && cur === 0 && t.current < 1 ? 0 : chapters[target]!.end;
    apply(to);
    setEnded(to >= duration);
  }, [stop, apply, chapters, starts, duration]);

  const els = useMemo(() => new Map<string, RefCallback<Element>>(), [tl]);
  /** ref callback for the actor with this id */
  const bind = useCallback((id: string): RefCallback<Element> => {
    let cb = els.get(id);
    if (!cb) { cb = (el) => tl.bind(id, el); els.set(id, cb); }
    return cb;
  }, [tl, els]);

  // first frame: the opening state when motion is allowed, the settled picture when it is not
  useLayoutEffect(() => {
    apply(reduced ? duration : 0);
    if (reduced) { chapterRef.current = chapters.length - 1; setChapter(chapters.length - 1); setEnded(true); }
    return () => { run.current = false; cancelAnimationFrame(raf.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, duration, apply]);

  // start when first seen; pause when it leaves the screen; resume only if we paused it
  useEffect(() => {
    const el = container.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      const vis = entries.some((e) => e.isIntersecting);
      if (vis) {
        if (!started.current && autoplay && !reduced) { started.current = true; play(); }
        else if (viewPaused.current) play();
      } else if (run.current) { viewPaused.current = true; stop(); }
    }, { threshold: 0.25 });
    io.observe(el);
    const onVis = () => { if (document.hidden && run.current) { viewPaused.current = true; stop(); } };
    document.addEventListener("visibilitychange", onVis);
    return () => { io.disconnect(); document.removeEventListener("visibilitychange", onVis); };
  }, [autoplay, reduced, play, stop]);

  return { bind, containerRef: container as React.RefObject<HTMLElement | null>, scrubRef: scrub, playing, ended, atStart, chapter, duration, play, pause, toggle, replay, seek, step, reduced };
}
