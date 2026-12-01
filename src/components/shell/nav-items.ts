/** One list of destinations, shared by the top nav, the command palette and the g-then-letter shortcuts. */
export interface NavItem {
  href: string;
  label: string;
  /** Second key of the `g` chord (g then this). */
  key: string;
  hint: string;
  /** Extra words the command palette matches on. */
  keywords?: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "Home", key: "h", hint: "The front of house", keywords: "landing start" },
  { href: "/green-room", label: "Green Room", key: "g", hint: "Upload a roster", keywords: "upload roster excel xlsx new" },
  { href: "/events", label: "Season", key: "s", hint: "Every event at a glance", keywords: "events dashboard list" },
  { href: "/needs-you", label: "Needs you", key: "n", hint: "Everything that needs a person", keywords: "inbox urgent attention todo alerts" },
  { href: "/mail", label: "Mail Room", key: "m", hint: "Every email sent and received", keywords: "email inbox outbox messages" },
  { href: "/insights", label: "Insights", key: "i", hint: "Response funnel and money saved", keywords: "analytics charts" },
  { href: "/ask", label: "Ask", key: "a", hint: "Ask a question", keywords: "question chat gemini" },
  { href: "/how-it-works", label: "How it works", key: "w", hint: "The rules, step by step", keywords: "rules explain" },
  { href: "/trust", label: "Trust", key: "t", hint: "What is guaranteed, and what is not", keywords: "safety invariants" },
  { href: "/api-docs", label: "API", key: "d", hint: "Copy-paste curl for every call", keywords: "docs rest curl openapi" },
] as const;

export const EXTRA_PAGES: readonly NavItem[] = [
  { href: "/demo", label: "Watch a sample show", key: "", hint: "A scripted demo run", keywords: "demo sample" },
] as const;

export const REPO_URL = "https://github.com/siddhantbassi-commits/basilandbrassevents";

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}
