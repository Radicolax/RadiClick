import type { MouseEvent } from "react";

// WebKit may place the caret after focus, overwriting the selection. Handle
// primary mouse presses before that default action. Leave context clicks alone.
export function selectNumber(event: MouseEvent<HTMLInputElement>) {
  if (event.button !== 0 || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  event.currentTarget.focus();
  event.currentTarget.select();
}
