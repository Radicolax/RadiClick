import { selectNumber } from "./numberInput";
import { Repeat2 } from "lucide-react";
import {
  initialRange,
  readInterval,
  validInterval,
  type IntervalDraft,
} from "../bridge/interval";

function Milliseconds({
  name,
  value,
  invalid,
  change,
}: {
  name: string;
  value: string;
  invalid?: boolean;
  change: (v: string) => void;
}) {
  return (
    <input
      aria-label={name + "（毫秒）"}
      inputMode="numeric"
      autoComplete="off"
      value={value}
      aria-invalid={!!invalid || !validInterval(value)}
      onMouseDown={selectNumber}
      onFocus={(e) => e.target.select()}
      onClick={(e) => e.currentTarget.select()}
      onBlur={() => {
        if (validInterval(value)) change(String(+value));
      }}
      onChange={(e) => {
        const raw = e.target.value.normalize("NFKC");
        if (/^\d*$/.test(raw)) change(raw);
      }}
    />
  );
}

export function Interval({
  separate,
  draft,
  update,
}: {
  separate: boolean;
  draft: IntervalDraft;
  update: (v: IntervalDraft) => void;
}) {
  const { min, max, error } = readInterval(draft);
  return (
    <div className={"line gap-row" + (draft.random ? " variable" : "")}>
      <h2>
        <Repeat2 />
        {separate ? "同点间隔" : "点击间隔"}
      </h2>
      <button
        type="button"
        role="switch"
        aria-checked={draft.random}
        className="random-switch"
        title={
          separate ? "只在同一位置重复点击时随机等待" : "每两次点击之间随机等待"
        }
        onClick={() =>
          update({
            ...draft,
            random: !draft.random,
            range: draft.range ?? initialRange(draft.fixed),
          })
        }
      >
        <span aria-hidden="true" />
        随机延迟
      </button>
      <div
        className="gap-input"
        role="group"
        aria-label={draft.random ? "随机间隔范围" : "固定间隔"}
      >
        {max !== undefined ? (
          <>
            <Milliseconds
              name="最短间隔"
              value={min}
              change={(v) => update({ ...draft, range: [v, max] })}
            />
            <span aria-hidden="true">–</span>
            <Milliseconds
              name="最长间隔"
              value={max}
              invalid={error === "InvalidIntervalRange"}
              change={(v) => update({ ...draft, range: [min, v] })}
            />
          </>
        ) : (
          <Milliseconds
            name="点击间隔"
            value={min}
            change={(fixed) => update({ ...draft, fixed })}
          />
        )}
        毫秒
      </div>
    </div>
  );
}
