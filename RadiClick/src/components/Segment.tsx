import {
  useRef,
  useEffect,
  type PointerEvent,
  type ReactNode,
  type CSSProperties,
} from "react";

// Position is in cell widths. The thumb moves separately from the committed
// option so a cancelled drag can land back on its starting value.
export function Segment({
  label,
  value,
  options,
  onChange,
  small = false,
}: {
  label: string;
  value: boolean;
  options: [ReactNode, ReactNode];
  onChange: (v: boolean) => void;
  small?: boolean;
}) {
  const motion = useRef({
    frame: 0,
    last: 0,
    x: +value,
    velocity: 0,
    goal: +value,
  });
  const drag = useRef<{
    id: number;
    start: number;
    index: number;
    moving: boolean;
  } | null>(null);
  useEffect(() => () => cancelAnimationFrame(motion.current.frame), []);
  const spring = (rail: HTMLDivElement, goal: number) => {
    const m = motion.current;
    m.goal = goal;
    if (
      matchMedia(
        "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active)",
      ).matches
    ) {
      cancelAnimationFrame(m.frame);
      m.frame = 0;
      m.x = goal;
      m.velocity = 0;
      rail.style.removeProperty("--slide");
      delete rail.dataset.held;
      return;
    }
    if (m.frame) return;
    m.last = performance.now();
    rail.dataset.held = "";
    const tick = (time: number) => {
      const dt = Math.min(0.03, Math.max(0.001, (time - m.last) / 1000));
      m.last = time;
      // Damped spring, with small substeps to keep low-refresh displays stable.
      for (let i = 0; i < 3; i++) {
        m.velocity += (((m.goal - m.x) * 510 - m.velocity * 35) * dt) / 3;
        m.x += (m.velocity * dt) / 3;
      }
      const pull = Math.min(0.15, Math.abs(m.velocity) * 0.016);
      rail.style.setProperty("--slide", m.x.toFixed(4));
      rail.style.setProperty("--stretch", (1.038 + pull).toFixed(3));
      rail.style.setProperty("--rise", (1.16 - pull * 0.54).toFixed(3));
      if (Math.abs(m.goal - m.x) < 0.003 && Math.abs(m.velocity) < 0.05) {
        m.frame = 0;
        m.x = m.goal;
        m.velocity = 0;
        if (!drag.current) {
          delete rail.dataset.held;
          for (const prop of ["--slide", "--stretch", "--rise"])
            rail.style.removeProperty(prop);
        }
      } else m.frame = requestAnimationFrame(tick);
    };
    m.frame = requestAnimationFrame(tick);
  };
  const pointer = (e: PointerEvent<HTMLDivElement>) => {
    const rail = e.currentTarget;
    if (e.type !== "pointerdown" && e.pointerId !== drag.current?.id) return;
    const rect = rail.getBoundingClientRect(),
      half = (rect.width - 6) / 2;
    if (e.type === "pointerdown") {
      if (e.button !== 0 || !e.isPrimary || drag.current) return;
      const index = Number(e.clientX >= rect.left + rect.width / 2);
      drag.current = {
        id: e.pointerId,
        start: e.clientX,
        index,
        moving: false,
      };
      rail.setPointerCapture(e.pointerId);
      if (!motion.current.frame) motion.current.x = +value;
      rail.style.setProperty("--slide", String(motion.current.x));
      spring(rail, index);
      rail.dataset.preview = String(index);
    } else if (drag.current) {
      const d = drag.current;
      const dx = e.clientX - d.start;
      if (Math.abs(dx) > 4) d.moving = true;
      const x = d.moving
        ? Math.min(1.045, Math.max(-0.045, d.index + dx / half))
        : d.index;
      if (e.type === "pointermove") {
        rail.dataset.preview = String(Number(x >= 0.5));
        spring(rail, x);
      } else {
        const commit =
          e.type === "pointerup" &&
          e.clientY >= rect.top - 22 &&
          e.clientY <= rect.bottom + 22;
        const next = commit ? x >= 0.5 : value;
        drag.current = null;
        delete rail.dataset.preview;
        spring(rail, +next);
        if (next !== value) onChange(next);
      }
    }
  };
  return (
    <div
      className={"segment" + (small ? " small" : "")}
      role="group"
      aria-label={label}
      style={{ "--at": +value } as CSSProperties}
      onPointerDown={pointer}
      onPointerMove={pointer}
      onPointerUp={pointer}
      onPointerCancel={pointer}
      onLostPointerCapture={pointer}
    >
      <i aria-hidden="true" />
      {options.map((name, i) => (
        <button
          key={i}
          type="button"
          aria-pressed={value === !!i}
          onClick={(e) => {
            if (e.detail === 0) onChange(!!i);
          }}
          onKeyDown={(e) => {
            if (["ArrowRight", "ArrowLeft"].includes(e.key)) {
              e.preventDefault();
              const next = e.key === "ArrowRight";
              onChange(next);
              e.currentTarget.parentElement
                ?.querySelectorAll("button")
                [+next].focus();
            }
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
