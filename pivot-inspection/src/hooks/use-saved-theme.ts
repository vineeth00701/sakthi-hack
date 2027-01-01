import { useEffect } from "react";

/** Applies the light or dark choice made in the workspace to the other pages. */
export function useSavedTheme() {
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("pivot-theme");
    } catch {
      /* private mode */
    }
    document.documentElement.dataset["theme"] = saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  }, []);
}
