"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Command, Menu, X } from "lucide-react";
import { NAV_ITEMS, isActive } from "./nav-items";
import ThemeToggle from "./ThemeToggle";
import Logo from "./Logo";
import styles from "./shell.module.css";

export default function TopNav() {
  const pathname = usePathname() || "/";
  const [open, setOpen] = useState(false);
  const [mac, setMac] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent));
  }, []);
  // Close the phone menu on navigation.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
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

  const links = NAV_ITEMS.map((it) => {
    const active = isActive(pathname, it.href);
    return (
      <li key={it.href}>
        <Link href={it.href} className={`${styles.link} ${active ? styles.linkActive : ""}`} aria-current={active ? "page" : undefined}>
          {it.label}
        </Link>
      </li>
    );
  });

  return (
    <header className={styles.header}>
      <div className={`cc-container ${styles.bar}`}>
        <Link href="/" className={styles.brand} aria-label="Basil & Brass Events, home">
          <Logo />
          <span className={styles.brandText}>Basil &amp; Brass Events</span>
        </Link>
        <nav aria-label="Main" className={styles.desktopNav}>
          <ul className={styles.list}>{links}</ul>
        </nav>
        <div className={styles.tools}>
          <button type="button" className={styles.paletteBtn} onClick={openPalette} aria-keyshortcuts="Control+K Meta+K" aria-label="Search and jump to a page (command palette)">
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
        <ul className={styles.mobileList}>{links}</ul>
        <button type="button" className={`cc-btn cc-btn--sm ${styles.mobilePalette}`} onClick={() => { setOpen(false); openPalette(); }}>
          <Command size={16} aria-hidden="true" /> Search everything
        </button>
      </nav>
    </header>
  );
}
