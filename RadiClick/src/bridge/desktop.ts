import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import type { Snapshot } from "./model";

export const desktop = isTauri();
export async function send<T>(cmd: string, args?: Record<string, unknown>) {
  if (!desktop) throw "Offline";
  return invoke<T>(cmd, args);
}
export function subscribe(
  receive: (s: Snapshot, refresh?: boolean) => void,
  close: () => void,
  fail: () => void,
) {
  let disposed = false;
  const handlers: UnlistenFn[] = [];
  async function start() {
    if (!desktop) return;
    try {
      const off = await listen<Snapshot>("task-changed", (e) =>
        receive(e.payload),
      );
      if (disposed) return off();
      handlers.push(off);
      const quit = await listen("confirm-close", close);
      if (disposed) return quit();
      handlers.push(quit);
      const s = await send<Snapshot>("get_snapshot");
      if (!disposed) receive(s, true);
    } catch {
      if (!disposed) fail();
    }
  }
  void start();
  return () => {
    disposed = true;
    handlers.forEach((fn) => fn());
  };
}
export async function fit(height: number) {
  if (!desktop) return;
  const w = getCurrentWindow(),
    scale = await w.scaleFactor(),
    size = (await w.innerSize()).toLogical(scale);
  // Some macOS WebViews report the title bar inside the content dimensions.
  const inset = Math.max(0, Math.min(60, size.height - window.innerHeight));
  if (Math.abs(window.innerHeight - height) > 1)
    await w.setSize(new LogicalSize(size.width, height + inset));
}
