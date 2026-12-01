"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Keyboard, Search, Sun, Theater, X } from "lucide-react";
import { fetchRuns } from "@/lib/client/api";
import type { RunSummary } from "@/lib/types";
import { playCurtain } from "@/components/curtain/curtain-control";
import { announceNavigation } from "@/components/motion/RouteProgress";
import { EXTRA_PAGES, NAV_ITEMS } from "./nav-items";
import { applyTheme, readTheme } from "./theme";
import Overlay from "./Overlay";
import styles from "./shell.module.css";

interface Cmd {
  id: string;
  group: "Pages" | "Recent events" | "Actions";
  label: string;
  hint?: string;
  keywords?: string;
  run: () => void;
  icon?: "theme" | "curtain" | "keys";
}

/** Is the user typing somewhere? Single-key shortcuts must stay out of the way. */
function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export default function ShellOverlays() {
  const router = useRouter();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [mac, setMac] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const chord = useRef<number>(0);

  useEffect(() => setMac(/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)), []);

  const go = useCallback((href: string) => { announceNavigation(); router.push(href); }, [router]);

  // Global keys: Cmd/Ctrl+K, ?, and g then a letter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setHelpOpen(false);
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (e.key === "?") {
        e.preventDefault();
        setPaletteOpen(false);
        setHelpOpen(true);
        return;
      }
      if (paletteOpen || helpOpen) return;
      const now = Date.now();
      if (e.key === "g" && !e.shiftKey) {
        chord.current = now;
        return;
      }
      if (chord.current && now - chord.current < 1400) {
        const hit = NAV_ITEMS.find((n) => n.key === e.key.toLowerCase());
        chord.current = 0;
        if (hit) {
          e.preventDefault();
          go(hit.href);
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const onOpen = () => setPaletteOpen(true);
    const onHelp = () => setHelpOpen(true);
    window.addEventListener("cc-open-palette", onOpen);
    window.addEventListener("cc-open-help", onHelp);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("cc-open-palette", onOpen);
      window.removeEventListener("cc-open-help", onHelp);
    };
  }, [go, paletteOpen, helpOpen]);

  // Recent events, fetched when the palette opens.
  useEffect(() => {
    if (!paletteOpen) return;
    setQuery("");
    setActive(0);
    let alive = true;
    void fetchRuns(8).then((r) => {
      if (alive) setRuns(r.ok ? r.events : []);
    });
    return () => {
      alive = false;
    };
  }, [paletteOpen]);

  const commands = useMemo<Cmd[]>(() => {
    const pages: Cmd[] = [...NAV_ITEMS, ...EXTRA_PAGES].map((p) => ({ id: `page:${p.href}`, group: "Pages", label: p.label, hint: p.hint, keywords: p.keywords, run: () => go(p.href) }));
    const events: Cmd[] = (runs ?? []).map((r) => ({
      id: `run:${r.runId}`,
      group: "Recent events",
      label: r.eventName,
      hint: `${r.eventId} · ${r.phase.toLowerCase()} · ${r.headcount}/${r.capacity} seats`,
      keywords: `${r.eventId} ${r.phase}`,
      run: () => go(`/events/${r.runId}`),
    }));
    const acts: Cmd[] = [
      { id: "act:theme", group: "Actions", label: "Toggle house lights", hint: "Dark and light", keywords: "theme dark light mode", icon: "theme", run: () => applyTheme(readTheme() === "dark" ? "light" : "dark") },
      { id: "act:curtain", group: "Actions", label: "Raise the curtain again", hint: "Replay the opening", keywords: "intro animation", icon: "curtain", run: () => setTimeout(playCurtain, 120) },
      { id: "act:keys", group: "Actions", label: "Keyboard shortcuts", hint: "Press ? any time", keywords: "help keys", icon: "keys", run: () => setTimeout(() => setHelpOpen(true), 60) },
    ];
    return [...pages, ...events, ...acts];
  }, [runs, go]);

  const results = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return commands;
    return commands.filter((c) => {
      const hay = `${c.label} ${c.hint ?? ""} ${c.keywords ?? ""}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [commands, query]);

  useEffect(() => setActive((a) => Math.min(a, Math.max(0, results.length - 1))), [results.length]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (c: Cmd | undefined) => {
    if (!c) return;
    setPaletteOpen(false);
    c.run();
  };

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (results.length ? (a + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (results.length ? (a - 1 + results.length) % results.length : 0));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(Math.max(0, results.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(results[active]);
    }
  };

  let lastGroup = "";
  const mod = mac ? "⌘" : "Ctrl";

  return (
    <>
      <Overlay open={paletteOpen} onClose={() => setPaletteOpen(false)} label="Command palette" side="top" initialFocus={inputRef}>
        <div className={styles.palette}>
          <div className={styles.paletteInputRow}>
            <Search size={18} aria-hidden="true" />
            <input
              ref={inputRef}
              role="combobox"
              aria-expanded="true"
              aria-controls="palette-list"
              aria-activedescendant={results[active] ? `palette-opt-${active}` : undefined}
              aria-autocomplete="list"
              aria-label="Search pages, events and actions"
              placeholder="Jump to a page or an event…"
              className={styles.paletteInput}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onInputKey}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className={styles.iconBtnSm} onClick={() => setPaletteOpen(false)} aria-label="Close command palette">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <ul id="palette-list" role="listbox" aria-label="Results" ref={listRef} className={styles.paletteList}>
            {results.length === 0 && <li className={styles.paletteEmpty} role="presentation">Nothing matches “{query}”. Try a page name or an event id such as EV-01.</li>}
            {results.map((c, i) => {
              const head = c.group !== lastGroup ? c.group : null;
              lastGroup = c.group;
              return [
                head && (
                  <li key={`h-${c.group}`} role="presentation" className={styles.paletteGroup}>
                    {head}
                  </li>
                ),
                <li
                  key={c.id}
                  id={`palette-opt-${i}`}
                  data-idx={i}
                  style={{ ["--i" as string]: i }}
                  role="option"
                  aria-selected={i === active}
                  className={`${styles.paletteOpt} ${i === active ? styles.paletteOptActive : ""}`}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => choose(c)}
                >
                  <span className={styles.paletteIcon} aria-hidden="true">
                    {c.icon === "theme" ? <Sun size={16} /> : c.icon === "curtain" ? <Theater size={16} /> : c.icon === "keys" ? <Keyboard size={16} /> : <CornerDownLeft size={14} />}
                  </span>
                  <span className={styles.paletteLabel}>{c.label}</span>
                  {c.hint && <span className={styles.paletteHint}>{c.hint}</span>}
                </li>,
              ];
            })}
          </ul>
          <div className={styles.paletteFoot} aria-hidden="true">
            <span><kbd className="cc-kbd">↑</kbd> <kbd className="cc-kbd">↓</kbd> move</span>
            <span><kbd className="cc-kbd">Enter</kbd> open</span>
            <span><kbd className="cc-kbd">Esc</kbd> close</span>
          </div>
        </div>
      </Overlay>

      <Overlay open={helpOpen} onClose={() => setHelpOpen(false)} label="Keyboard shortcuts">
        <div className={styles.help}>
          <div className={styles.helpHead}>
            <h2>Keyboard shortcuts</h2>
            <button type="button" className={styles.iconBtnSm} onClick={() => setHelpOpen(false)} aria-label="Close keyboard shortcuts">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <dl className={styles.helpList}>
            <div><dt><kbd className="cc-kbd">{mod}</kbd> <kbd className="cc-kbd">K</kbd></dt><dd>Command palette: any page, recent events, actions</dd></div>
            <div><dt><kbd className="cc-kbd">?</kbd></dt><dd>This sheet</dd></div>
            <div><dt><kbd className="cc-kbd">Esc</kbd></dt><dd>Close a dialog, the menu or a popover</dd></div>
            {NAV_ITEMS.map((n) => (
              <div key={n.href} style={{ ["--i" as string]: 3 + NAV_ITEMS.indexOf(n) }}><dt><kbd className="cc-kbd">g</kbd> then <kbd className="cc-kbd">{n.key}</kbd></dt><dd>Go to {n.label}</dd></div>
            ))}
          </dl>
          <p className={styles.helpNote}>Shortcuts pause while you are typing in a field. On an event page the tabs answer to the arrow keys, Home and End.</p>
        </div>
      </Overlay>
    </>
  );
}
