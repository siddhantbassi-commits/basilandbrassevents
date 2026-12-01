import PageTransition from "@/components/motion/PageTransition";

/** A template remounts on every navigation, which is what lets the page's soft entrance play each time. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <PageTransition>{children}</PageTransition>;
}
