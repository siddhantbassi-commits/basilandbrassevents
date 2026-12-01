"use client";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { useId, type ReactNode } from "react";
import type { Chapter, useTimelinePlayer } from "@/components/motion/useTimelinePlayer";
import "./diagrams.css";

type Player = ReturnType<typeof useTimelinePlayer>;

/**
 * The shared shell of every timeline diagram: the stage (an SVG), a live caption for the current chapter, real controls
 * (play or pause, replay, step back, step on, scrub) and the whole story in words for anyone who would rather read it.
 * Reduced motion: the stage shows its settled picture, Play and Replay give way to the step buttons.
 */
export default function DiagramFrame({ title, description, player, chapters, children, kicker, footnote, textLabel = "The story in words", compactControls = false, extra }: {
  title: string;
  description: string;
  player: Player;
  chapters: readonly Chapter[];
  children: ReactNode;
  kicker?: string;
  footnote?: string;
  textLabel?: string;
  compactControls?: boolean;
  extra?: ReactNode;
}) {
  const uid = useId();
  const { playing, ended, chapter, duration, reduced } = player;
  const c = chapters[chapter] ?? chapters[0]!;
  return (
    <figure className="dg" ref={player.containerRef as React.RefObject<HTMLElement & HTMLDivElement>} aria-labelledby={`${uid}-t`}>
      <div className="dg__stage">
        {children}
      </div>
      <figcaption className="dg__cap">
        <p id={`${uid}-t`} className="sr-only">{title}. {description}</p>
        <div className="dg__now" aria-live={playing ? "off" : "polite"} aria-atomic="true">
          {kicker ? <span className="dg__kicker">{kicker}</span> : null}
          <strong key={c.id} className="dg__now-t">{c.title}</strong>
          <span key={`${c.id}-x`} className="dg__now-x">{c.text}</span>
        </div>
        <div className={`dg__bar ${compactControls ? "dg__bar--compact" : ""}`}>
          <div className="dg__btns" role="group" aria-label="Animation controls">
            {reduced ? null : (
              <button type="button" className="dg__btn dg__btn--main" onClick={player.toggle} aria-label={playing ? "Pause the animation" : ended ? "Replay the animation" : "Play the animation"}>
                {playing ? <Pause size={16} aria-hidden="true" /> : ended ? <RotateCcw size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
                <span>{playing ? "Pause" : ended ? "Replay" : "Play"}</span>
              </button>
            )}
            <button type="button" className="dg__btn" onClick={() => player.step(-1)} disabled={player.atStart && !playing} aria-label="Back, to the previous step"><ChevronLeft size={16} aria-hidden="true" /><span className="dg__btn-t">Back</span></button>
            <button type="button" className="dg__btn" onClick={() => player.step(1)} disabled={ended} aria-label="Step, to the next step"><span className="dg__btn-t">Step</span><ChevronRight size={16} aria-hidden="true" /></button>
            {reduced ? null : <button type="button" className="dg__btn dg__btn--icon" onClick={player.replay} aria-label="Restart from the beginning" title="Restart"><RotateCcw size={16} aria-hidden="true" /></button>}
          </div>
          <input
            ref={player.scrubRef}
            className="dg__scrub"
            type="range"
            min={0}
            max={duration}
            step={20}
            defaultValue={0}
            aria-label="Scrub through the animation"
            aria-valuetext={c.title}
            onChange={(e) => player.seek(Number(e.target.value))}
          />
        </div>
        {extra}
        <details className="dg__text">
          <summary>{textLabel}</summary>
          <ol>{chapters.map((ch) => <li key={ch.id}><strong>{ch.title}.</strong> {ch.text}</li>)}</ol>
        </details>
        {footnote ? <p className="dg__foot">{footnote}</p> : null}
      </figcaption>
    </figure>
  );
}
