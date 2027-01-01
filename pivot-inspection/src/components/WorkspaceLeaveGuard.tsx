import { useBlocker } from "@tanstack/react-router";

/**
 * Asks before leaving the workspace with work that is not saved. The workspace
 * shows "Draft" (rather than "Draft saved" or "Released") while that is so.
 */
export function WorkspaceLeaveGuard() {
  useBlocker({
    shouldBlockFn: () => {
      const unsaved = document.getElementById("layoutStatusBadge")?.textContent === "Draft";
      const count = Number(document.getElementById("statTotalChars")?.textContent) || 0;
      if (!unsaved || !count) return false;
      return !window.confirm("This layout has changes that are not saved. Leave the workspace?");
    },
    enableBeforeUnload: false,
  });
  return null;
}
