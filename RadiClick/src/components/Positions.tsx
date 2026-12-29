import { selectNumber } from "./numberInput";
import {
  ArrowDown,
  ArrowUp,
  LocateFixed,
  MapPin,
  Plus,
  Minus,
  Trash2,
  MousePointerClick,
  Timer,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { coords, type Point } from "../bridge/model";
import { validCount, type Row, type Setting } from "../bridge/planner";
import { Interval } from "./Interval";
import type { IntervalDraft } from "../bridge/interval";
import { Calendar, TimeFields } from "./Time";

export function Counter({
  count,
  change,
  prefix = "",
}: {
  count: string;
  change: (v: string) => void;
  prefix?: string;
}) {
  const step = (d: number) =>
    change(String(Math.max(1, Math.min(999, (+count || 0) + d))));
  return (
    <div className="stepper">
      <button
        aria-label={prefix + "减少次数"}
        disabled={+count <= 1}
        onClick={() => step(-1)}
      >
        <Minus />
      </button>
      <label>
        <input
          aria-label={prefix + "点击次数"}
          value={count}
          inputMode="numeric"
          aria-invalid={!validCount(count)}
          onMouseDown={selectNumber}
          onFocus={(e) => e.target.select()}
          onClick={(e) => e.currentTarget.select()}
          onBlur={() => {
            if (validCount(count)) change(String(+count));
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              step(e.key === "ArrowUp" ? 1 : -1);
            }
          }}
          onChange={(e) => {
            const raw = e.target.value.normalize("NFKC");
            if (/^\d*$/.test(raw)) change(raw);
          }}
        />
        次
      </label>
      <button
        aria-label={prefix + "增加次数"}
        disabled={+count >= 999}
        onClick={() => step(1)}
      >
        <Plus />
      </button>
    </div>
  );
}
export function Positions({
  items,
  multi,
  separate,
  after,
  rows,
  today,
  tomorrow,
  pick,
  edit,
  change,
  interval,
  setInterval,
  needsGap,
  singleCount,
  invalid,
}: {
  items: Point[];
  multi: boolean;
  separate: boolean;
  after: boolean;
  rows: Row[];
  today: string;
  tomorrow: string;
  pick: (id?: string) => void;
  edit: (p: Point[]) => void;
  change: (id: string, v: Partial<Setting>) => void;
  interval: IntervalDraft;
  setInterval: (v: IntervalDraft) => void;
  needsGap: boolean;
  singleCount: string;
  invalid: number;
}) {
  const list = useRef<HTMLOListElement>(null);
  const length = useRef(items.length);
  useEffect(() => {
    if (list.current && items.length > length.current)
      list.current.scrollTop = list.current.scrollHeight;
    length.current = items.length;
  }, [items.length]);
  const p = items[0];
  const move = (i: number, d: number) => {
    if (!items[i + d]) return;
    const next = items.slice();
    next.splice(i + d, 0, ...next.splice(i, 1));
    edit(next);
  };
  const row = (p: Point) => (
    <div
      className="target-text"
      title={p.appLabel + " · " + p.displayLabel + " · " + coords(p)}
    >
      <b>{coords(p)}</b>
      <span>
        {p.displayLabel} · {p.appLabel}
      </span>
    </div>
  );
  return (
    <>
      <div className="line position-heading">
        <h2>
          <MapPin />
          点击位置
          {multi && items.length > 0 && (
            <span className="size-note">{items.length}</span>
          )}
        </h2>
        {multi && p ? (
          <button className="add" onClick={() => pick()}>
            <Plus size={15} />
            添加位置
          </button>
        ) : (
          <span className="position-note">
            {multi ? "至少两个不同位置" : ""}
          </span>
        )}
      </div>
      {!multi || !p ? (
        <div className={"target " + (!p ? "empty" : "")}>
          <span className="aim">
            <LocateFixed size={22} />
          </span>
          {p ? (
            row(p)
          ) : (
            <div className="target-text">
              <b>尚未选择</b>
              <span>
                {multi ? "依次选取屏幕上的位置" : "在屏幕上选择一个点"}
              </span>
            </div>
          )}
          <button className="tint" onClick={() => pick(p?.pickId)}>
            {p ? "重新选取" : multi ? "添加位置" : "选取位置"}
          </button>
        </div>
      ) : (
        <ol
          ref={list}
          className={"positions" + (separate ? " separate" : "")}
          aria-label="位置列表"
        >
          {items.map((item, i) => {
            const r = rows[i],
              id = r.id,
              prefix = "位置 " + (i + 1) + " ";
            const counter = (
              <Counter
                prefix={prefix}
                count={r.count}
                change={(count) => change(id, { count })}
              />
            );
            return (
              <li
                key={id}
                className={invalid === i ? "invalid" : ""}
                onKeyDown={(e) => {
                  if (separate || e.target instanceof HTMLInputElement) return;
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.preventDefault();
                    move(i, e.key === "ArrowUp" ? -1 : 1);
                  }
                }}
              >
                <div className="point-summary">
                  <span className="num">{i + 1}</span>
                  {row(item)}
                  {!separate && counter}
                  <div className="actions">
                    {!separate && (
                      <>
                        <button
                          aria-label={"上移位置 " + (i + 1)}
                          title="上移"
                          disabled={!i}
                          onClick={() => move(i, -1)}
                        >
                          <ArrowUp />
                        </button>
                        <button
                          aria-label={"下移位置 " + (i + 1)}
                          title="下移"
                          disabled={i === items.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          <ArrowDown />
                        </button>
                      </>
                    )}
                    <button
                      aria-label={"重选位置 " + (i + 1)}
                      onClick={() => pick(id)}
                    >
                      重选
                    </button>
                    <button
                      className="remove"
                      title="删除"
                      aria-label={"删除位置 " + (i + 1)}
                      onClick={() => edit(items.filter((q) => q.pickId !== id))}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
                {separate && (
                  <div className="point-settings">
                    {after ? (
                      <span className="wait-label">
                        <Timer size={14} />
                        延时
                      </span>
                    ) : (
                      <Calendar
                        prefix={prefix}
                        date={r.at.date}
                        today={today}
                        tomorrow={tomorrow}
                        change={(date) => change(id, { at: { ...r.at, date } })}
                      />
                    )}
                    <TimeFields
                      prefix={prefix}
                      after={after}
                      value={after ? r.delay : r.at.time}
                      onChange={(time) =>
                        change(
                          id,
                          after ? { delay: time } : { at: { ...r.at, time } },
                        )
                      }
                    />
                    {counter}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {(!multi || needsGap) && (
        <section className={"options" + (multi ? " only-gap" : "")}>
          {!multi && (
            <div className="line">
              <h2>
                <MousePointerClick />
                点击次数
              </h2>
              <Counter
                count={singleCount}
                change={(count) => change(p?.pickId ?? "", { count })}
              />
            </div>
          )}
          {needsGap && (
            <Interval
              separate={separate}
              draft={interval}
              update={setInterval}
            />
          )}
        </section>
      )}
    </>
  );
}
