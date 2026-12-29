import { useEffect } from "react";

// Light is painted only on the material under the pointer. Interpolate locally,
// let the bevel settle when the pointer leaves, then stop requesting frames.
export function useGlassLight() {
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const calm = matchMedia(
      "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active), (pointer: coarse)",
    );
    const surfaces =
      ".digits:not(.compact),.target,.positions,.countdown,.outcome,.progress dl,dialog,.segment,.primary:enabled,.tint,.add";
    type Reflection = { x: number; y: number; toX: number; toY: number };
    const lights = new Map<HTMLElement, Reflection>();
    let frame = 0,
      last: HTMLElement | null = null;
    const draw = () => {
      frame = 0;
      for (const [el, l] of lights) {
        if (!el.isConnected || calm.matches) {
          lights.delete(el);
          continue;
        }
        const rest = Math.abs(l.toX - l.x) + Math.abs(l.toY - l.y) < 0.003;
        l.x += (l.toX - l.x) * (rest ? 1 : 0.23);
        l.y += (l.toY - l.y) * (rest ? 1 : 0.23);
        const angle = (Math.atan2(l.y - 0.5, l.x - 0.5) * 180) / Math.PI + 90;
        el.style.setProperty("--ray", angle.toFixed(1) + "deg");
        el.style.setProperty("--light-x", (l.x * 100).toFixed(1) + "%");
        el.style.setProperty("--light-y", (l.y * 100).toFixed(1) + "%");
        if (rest && el !== last) lights.delete(el);
        if (!rest && !frame) frame = requestAnimationFrame(draw);
      }
    };
    const move = (e?: PointerEvent) => {
      if (calm.matches || e?.pointerType === "touch") return;
      const el =
        e?.target instanceof Element
          ? e.target.closest<HTMLElement>(surfaces)
          : null;
      if (last && last !== el) {
        const prev = lights.get(last);
        if (prev) {
          prev.toX = 0.18;
          prev.toY = 0;
        }
      }
      last = el;
      if (el && e) {
        const r = el.getBoundingClientRect();
        if (r.width && r.height) {
          const l = lights.get(el) ?? { x: 0.18, y: 0, toX: 0, toY: 0 };
          l.toX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          l.toY = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
          lights.set(el, l);
        }
      }
      if (lights.size && !frame) frame = requestAnimationFrame(draw);
    };
    const leave = () => move();
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      window.removeEventListener("blur", leave);
      cancelAnimationFrame(frame);
    };
  }, []);
}
