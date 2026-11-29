"use client";
import { Theater } from "lucide-react";
import { playCurtain } from "./curtain-control";

/** Footer control: raise the curtain again, on whatever page you are on. */
export default function ReplayCurtainButton({ className }: { className?: string }) {
  return (
    <button type="button" className={className} onClick={() => playCurtain()}>
      <Theater size={16} aria-hidden="true" /> Raise the curtain again
    </button>
  );
}
