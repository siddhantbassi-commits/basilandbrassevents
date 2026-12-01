"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Command, Menu, X } from "lucide-react";
import { m } from "motion/react";
import { useReducedMotionPref } from "@/components/motion/hooks";
import { useAttentionCount } from "@/components/console/useAttentionCount";
import { NAV_ITEMS, isActive, type NavItem } from "./nav-items";
import ThemeToggle from "./ThemeToggle";
import Logo from "./Logo";
import styles from "./shell.module.css";

/** The reference pages. Below about 1560px they tuck into a "More" menu so the ten destinations never crowd the bar; wider screens show them all. */
const MORE_HREFS = new Set(["/how-it-works", "/trust", "/api-docs"]);

export default function TopNav() {
  const pathname = usePathname() || "/";
  const [open, setOpen] = useState(false);
  const [mac, setMac] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const moreWrap = useRef<HTMLLIElement>(null);
  const reduced = useReducedMotionPref();
  const attention = useAttentionCount();

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent));
  }, []);
  // Close the phone menu on navigation.
  useEffect(() => {
    setOpen(false);
    setMoreOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMoreOpen(false);
        moreBtn.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!moreWrap.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (e.relatedTarget && !moreWrap.current?.contains(e.relatedTarget as Node)) setMoreOpen(false);
    };
    const wrap = moreWrap.current;
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    wrap?.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      wrap?.removeEventListener("focusout", onFocusOut);
    };
  }, [moreOpen]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuBtn.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const openPalette = () => window.dispatchEvent(new Event("cc-open-palette"));

  // One list, drawn twice (desktop bar and phone menu). Each copy has its own sliding brass indicator.
  const renderLink = (group: string, it: NavItem, extraClass = "") => {
    const active = isActive(pathname, it.href);
    return (
      <li key={it.href} className={extraClass}>
        <Link href={it.href} className={`${styles.link} ${active ? styles.linkActive : ""}`} aria-current={active ? "page" : undefined}>
          {active ? <m.span layoutId={`nav-ind-${group}`} className={styles.indicator} aria-hidden="true" transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38, mass: 0.9 }} /> : null}
          <span className={styles.linkText}>{it.label}</span>
          {it.href === "/needs-you" && attention && attention.total > 0 ? (
            <span className={`${styles.badge} ${attention.urgent > 0 ? styles.badgeUrgent : ""}`} key={attention.total}>
              {attention.total > 99 ? "99+" : attention.total}<span className="sr-only"> {attention.urgent > 0 ? "need you now" : "to look at"}</span>
            </span>
          ) : null}
        </Link>
      </li>
    );
  };
  const renderLinks = (group: string) => NAV_ITEMS.map((it) => renderLink(group, it));
  const moreItems = NAV_ITEMS.filter((it) => MORE_HREFS.has(it.href));
  const moreActive = moreItems.some((it) => isActive(pathname, it.href));
  const renderDesktop = () => (
    <>
      {NAV_ITEMS.map((it) => renderLink("d", it, MORE_HREFS.has(it.href) ? styles.secondary : ""))}
      <li ref={moreWrap} className={styles.moreWrap}>
        <button
          ref={moreBtn}
          type="button"
          className={`${styles.link} ${styles.moreBtn} ${moreActive ? styles.linkActive : ""}`}
          aria-expanded={moreOpen}
          aria-controls="nav-more"
          onClick={() => setMoreOpen((o) => !o)}
        >
          {moreActive ? <span className={styles.indicator} aria-hidden="true" /> : null}
          <span className={styles.linkText}>More<span className="sr-only"> pages: {moreItems.map((i) => i.label).join(", ")}</span></span>
          <ChevronDown size={14} aria-hidden="true" className={styles.moreChev} data-open={moreOpen ? "1" : "0"} />
        </button>
        <ul id="nav-more" className={styles.moreList} hidden={!moreOpen}>
          {moreItems.map((it) => (
            <li key={it.href}>
              <Link href={it.href} className={`${styles.moreLink} ${isActive(pathname, it.href) ? styles.moreLinkActive : ""}`} aria-current={isActive(pathname, it.href) ? "page" : undefined}>
                <span>{it.label}</span><span className={styles.moreHint}>{it.hint}</span>
              </Link>
            </li>
          ))}
        </ul>
      </li>
    </>
  );

  return (
    <header className={styles.header}>
      <div className={`cc-container ${styles.bar}`}>
        <Link href="/" className={styles.brand} aria-label="Basil & Brass Events, home">
          <Logo />
          <span className={styles.brandText}>Basil &amp; Brass Events</span>
        </Link>
        <nav aria-label="Main" className={styles.desktopNav}>
          <ul className={styles.list}>{renderDesktop()}</ul>
        </nav>
        <div className={styles.tools}>
          <button type="button" className={styles.paletteBtn} onClick={openPalette} aria-keyshortcuts="Control+K Meta+K" aria-label={`Jump to ${mac ? "⌘K" : "Ctrl K"} (search pages, events and actions)`}>
            <Command size={16} aria-hidden="true" />
            <span className={styles.paletteText}>Jump to</span>
            <kbd className="cc-kbd" suppressHydrationWarning>{mac ? "⌘K" : "Ctrl K"}</kbd>
          </button>
          <ThemeToggle />
          <button
            ref={menuBtn}
            type="button"
            className={`${styles.iconBtn} ${styles.menuBtn}`}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
        </div>
      </div>
      <nav id="mobile-menu" aria-label="Main (menu)" className={styles.mobileNav} hidden={!open}>
        <ul className={styles.mobileList}>{renderLinks("m")}</ul>
        <button type="button" className={`cc-btn cc-btn--sm ${styles.mobilePalette}`} onClick={() => { setOpen(false); openPalette(); }}>
          <Command size={16} aria-hidden="true" /> Search everything
        </button>
      </nav>
    </header>
  );
}
