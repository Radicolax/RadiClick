export type IntervalDraft = {
  fixed: string;
  random: boolean;
  range?: [string, string];
};

export const defaultInterval: IntervalDraft = { fixed: "300", random: false };

export function validInterval(v: string) {
  return /^\d{1,5}$/.test(v) && +v >= 100 && +v <= 60000;
}

export function initialRange(fixed: string): [string, string] {
  const start = validInterval(fixed) ? Math.min(59999, +fixed) : 300;
  return [String(start), String(Math.min(60000, start + 200))];
}

export function readInterval(draft: IntervalDraft) {
  const [min, max] = draft.random
    ? (draft.range ?? initialRange(draft.fixed))
    : [draft.fixed, undefined];
  const error =
    !validInterval(min) || (max !== undefined && !validInterval(max))
      ? "InvalidInterval"
      : max !== undefined && +max <= +min
        ? "InvalidIntervalRange"
        : "";
  return { min, max, error };
}
