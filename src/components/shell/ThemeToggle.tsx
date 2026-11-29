"use client";
import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { applyTheme, readTheme, subscribeTheme, type Theme } from "./theme";
import styles from "./shell.module.css";

/** "House lights": dark (down) is the default, light (up) is remembered in localStorage. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore<Theme>(subscribeTheme, readTheme, () => "dark");
  return [theme, applyTheme];
}

export default function ThemeToggle({ withLabel }: { withLabel?: boolean }) {
  const [theme, set] = useTheme();
  const up = theme === "light";
  return (
    <button
      type="button"
      className={styles.iconBtn}
      onClick={() => set(up ? "dark" : "light")}
      aria-pressed={up}
      aria-label={up ? "House lights up. Switch to lights down" : "House lights down. Switch to lights up"}
      title={up ? "House lights up" : "House lights down"}
      suppressHydrationWarning
    >
      {up ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
      {withLabel && <span suppressHydrationWarning>{up ? "Lights up" : "Lights down"}</span>}
    </button>
  );
}
