"use client";
import { useEffect } from "react";

/**
 * Marks the page as interactive (`data-hydrated` on <html>) once React has taken over. Scripts and tests that drive the page
 * right after it loads can wait for it, so a key press or click is never lost to a page that is still waking up.
 */
export default function HydrationMark() {
  useEffect(() => {
    document.documentElement.setAttribute("data-hydrated", "1");
  }, []);
  return null;
}
