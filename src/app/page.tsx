import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, Download, Play } from "lucide-react";
import RosterUpload from "@/components/console/RosterUpload";
import DetailTabs from "@/components/shell/landing/DetailTabs";
import StagePreview from "@/components/shell/landing/StagePreview";
import StatStrip from "@/components/shell/landing/StatStrip";
import { Reveal, Stagger } from "@/components/motion/Reveal";
import { JourneyDiagram } from "@/components/diagrams";
import styles from "@/components/shell/landing/landing.module.css";

export const metadata: Metadata = {
  title: { absolute: "Basil & Brass Events" },
  description: "RSVP and headcount desk. Upload a guest list; every guest is invited, chased at most twice, read in plain English and seated by a fixed rulebook. One final headcount, with the reasoning behind every seat.",
};

export default function Home() {
  return (
    <>
      <section className={styles.hero} aria-labelledby="hero-h">
        <div className={styles.beam} aria-hidden="true" />
        <div className={`cc-container ${styles.heroGrid}`}>
          <Stagger step={50}>
            <p className="cc-eyebrow">Basil &amp; Brass Events · RSVP and headcount desk</p>
            <h1 id="hero-h" className={styles.h1}>
              Know the headcount <em>before</em> the caterer asks.
            </h1>
            <p className={styles.lede}>
              Upload a guest list. Every guest is invited, the silent ones are nudged (twice, never more), every reply is read in plain English, and when the window closes you get one number to order for, with the reasoning behind every seat.
            </p>
            <div className={styles.cta}>
              <a href="#upload" className="cc-btn cc-btn--primary">
                Upload a roster <ArrowRight size={18} aria-hidden="true" />
              </a>
              <Link href="/demo" className="cc-btn">
                <Play size={16} aria-hidden="true" /> Watch a sample show
              </Link>
              <a href="/BasilBrass_Input_Template.xlsx" download className={styles.sampleLink}>
                <Download size={16} aria-hidden="true" /> Sample roster (.xlsx)
              </a>
            </div>
            <ul className={styles.trustLine}>
              <li>Gemini reads, code decides</li>
              <li>Never over capacity</li>
              <li>The caterer is never contacted</li>
            </ul>
          </Stagger>
          <Reveal delay={260}><StagePreview /></Reveal>
        </div>
      </section>

      <div className="cc-container">
        <section className={`${styles.section} ${styles.journey}`} aria-labelledby="journey-h">
          <Reveal className={`${styles.sectionHead} ${styles.journeyHead}`}>
            <p className="cc-eyebrow">The journey of an invitation</p>
            <h2 id="journey-h">From a spreadsheet to one number</h2>
            <p>Watch one roster become invitations, replies, tidy cards, a full room and a single headcount for the host.</p>
          </Reveal>
          <div className={styles.journeyDiagram}><JourneyDiagram /></div>
          <div className={styles.journeyStats}><StatStrip /></div>
        </section>

        <section id="details" className={styles.section} aria-labelledby="detail-h" style={{ scrollMarginTop: "calc(var(--nav-h) + 12px)" }}>
          <Reveal className={styles.sectionHead}>
            <p className="cc-eyebrow">The detail, one click away</p>
            <h2 id="detail-h">How it works, the rules, and what it never does</h2>
            <p>The short version of every rule, in one place. Pick a tab; each one is also written out in full on the pages linked below.</p>
          </Reveal>
          <Reveal><DetailTabs /></Reveal>
        </section>

        <section id="upload" className={styles.section} aria-labelledby="upload-h" style={{ scrollMarginTop: "calc(var(--nav-h) + 12px)" }}>
          <Reveal className={styles.uploadWrap}>
            <div className={styles.uploadCopy}>
              <p className="cc-eyebrow">Your turn</p>
              <h2 id="upload-h" style={{ fontSize: "clamp(1.9rem, 4.5vw, 3rem)" }}>Bring the guest list</h2>
              <p style={{ color: "var(--text-muted)" }}>One Excel file with a <strong>Guests</strong> sheet and an <strong>Event</strong> sheet. We check it in front of you first; nothing is sent to anyone until you say so.</p>
              <ul>
                <li>Every problem is reported at once, with the sheet, row and column.</li>
                <li>Sandbox mode keeps every email inside the system, so you can rehearse safely.</li>
              </ul>
              <div className={styles.uploadLinks}>
                <a href="/BasilBrass_Input_Template.xlsx" download className="cc-btn cc-btn--sm"><Download size={16} aria-hidden="true" /> Download the sample roster</a>
                <Link href="/demo" className="cc-btn cc-btn--sm"><Play size={15} aria-hidden="true" /> Watch a sample show</Link>
              </div>
            </div>
            <div className={styles.uploadBox}>
              <RosterUpload />
            </div>
          </Reveal>
        </section>

        <Stagger as="nav" className={styles.more} aria-label="Learn more">
          <Link href="/how-it-works" className={styles.moreLink}><strong>The rules, in full</strong><span>Every reminder, waitlist and tie-break, explained.</span></Link>
          <Link href="/trust" className={styles.moreLink}><strong>What is guaranteed</strong><span>And, plainly, what is not.</span></Link>
          <Link href="/api-docs" className={styles.moreLink}><strong>For developers</strong><span>A REST API with copy-paste curl.</span></Link>
        </Stagger>
      </div>
    </>
  );
}
