import {
  clock,
  dateKey,
  duration,
  format,
  parts,
  validate,
  type Parts,
  type Point,
  type Timing,
} from "./model";

export type When = { date: string; time: Parts };
export type Setting = { count: string; at?: When; delay?: Parts };
export type Settings = Record<string, Setting>;
export type Row = { id: string; count: string; at: When; delay: Parts };

export function asWhen(d: Date): When {
  return { date: dateKey(d), time: clock(d).split(":") as Parts };
}
export function shiftTime(w: When, seconds: number): When {
  const d = new Date(w.date + "T" + format(w.time));
  return Number.isFinite(d.getTime())
    ? asWhen(new Date(+d + seconds * 1000))
    : w;
}
export function parsePaste(input: string): Parts | null {
  let s = input.normalize("NFKC").trim();
  if (/^\d{3}(\d{2})?$/.test(s)) s = "0" + s;
  if (/^\d{4}(\d{2})?$/.test(s)) s = s.match(/../g)!.join(":");
  const m = /^(\d{1,2})\s*:\s*(\d{1,2})(?:\s*:\s*(\d{1,2}))?$/.exec(s);
  return m
    ? [
        m[1].padStart(2, "0"),
        m[2].padStart(2, "0"),
        (m[3] || "00").padStart(2, "0"),
      ]
    : null;
}
export function toTiming(
  time: Parts,
  date: string,
  after: boolean,
  zone: string,
): Timing {
  return after
    ? { kind: "after", durationMs: duration(time) * 1000 }
    : {
        kind: "at",
        localTime: format(time),
        localDate: date,
        expectedZone: zone,
      };
}

// Point identities survive deletion and reordering. A successful re-pick gets
// a new native token, but keeps the count and both time drafts from its row.
export function transfer(
  old: Point[],
  draft: Point[],
  saved: Settings,
): Settings {
  if (!draft.length) return old.length ? {} : saved;
  const out: Settings = {};
  draft.forEach(({ pickId }, i) => {
    out[pickId] = saved[pickId] ??
      (old.length === draft.length ? saved[old[i]?.pickId] : undefined) ??
      (i === 0 ? saved[""] : undefined) ?? { count: "1" };
  });
  return out;
}
export function makeRows(
  points: Point[],
  saved: Settings,
  form: When,
  delay: Parts,
  interval: string,
): Row[] {
  let nextAt = form,
    nextDelay = delay;
  return points.map(({ pickId: id }, i) => {
    const v = saved[id],
      count = v?.count ?? "1",
      at = v?.at ?? nextAt,
      wait = v?.delay ?? nextDelay;
    const step = Math.max(
      5,
      Math.ceil(
        ((Math.max(1, Math.min(999, +count)) - 1) *
          Math.min(60000, +interval || 300) +
          500) /
          1000,
      ),
    );
    const proposed = shiftTime(at, step);
    if (
      i === 0 ||
      proposed.date + format(proposed.time) > nextAt.date + format(nextAt.time)
    )
      nextAt = proposed;
    nextDelay = parts(
      Math.min(
        359999,
        Math.max(i === 0 ? 0 : duration(nextDelay), duration(wait) + step),
      ),
    );
    return { id, count, at, delay: wait };
  });
}
export function checkRows(rows: Row[], after: boolean, gap: string, now: Date) {
  const order = rows
    .map((r, i) => ({
      i,
      ms: after
        ? duration(r.delay) * 1000
        : +new Date(r.at.date + "T" + format(r.at.time)),
    }))
    .sort((a, b) => a.ms - b.ms);
  for (const [i, r] of rows.entries()) {
    const code = validate(
      after ? r.delay : r.at.time,
      after,
      r.at.date,
      now,
      false,
      "",
    );
    if (code) return { order, code, index: i };
  }
  for (let k = 1; k < order.length; k++) {
    const prev = order[k - 1],
      next = order[k];
    const repeat = +rows[prev.i].count - 1;
    if (next.ms - prev.ms < (repeat ? repeat * +gap : 0) + 200)
      return { order, code: "ScheduleConflict", index: next.i, other: prev.i };
  }
  return { order, code: "", index: -1 };
}
export const validCount = (s: string) => /^\d{1,3}$/.test(s) && +s > 0;
