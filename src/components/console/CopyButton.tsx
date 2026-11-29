"use client";
import "./console.css";
import { useState } from "react";
import { Check, Clipboard } from "lucide-react";

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export default function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  return (
    <button
      type="button"
      className="cx-btn cx-btn--ghost cx-btn--sm"
      onClick={async () => { setState((await copyText(text)) ? "ok" : "fail"); setTimeout(() => setState("idle"), 2000); }}
    >
      {state === "ok" ? <Check size={16} aria-hidden="true" /> : <Clipboard size={16} aria-hidden="true" />}
      <span role="status">{state === "ok" ? "Copied" : state === "fail" ? "Copy blocked" : label}</span>
    </button>
  );
}
