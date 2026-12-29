import { selectNumber } from "./numberInput";
import { useRef, useState, useEffect } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
} from "lucide-react";
import { dateKey, pad, type Parts } from "../bridge/model";
import { parsePaste } from "../bridge/planner";

export function TimeFields({
  value,
  after,
  onChange,
  prefix = "",
}: {
  value: Parts;
  after: boolean;
  onChange: (v: Parts) => void;
  prefix?: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const advanced = useRef(-1);
  const focus = (i: number) => {
    const el = refs.current[i];
    el?.focus();
    el?.select();
  };
  const update = (i: number, v: string) => {
    const t = [...value] as Parts;
    t[i] = v;
    onChange(t);
  };
  return (
    <div className={"digits" + (prefix ? " compact" : "")}>
      {["时", "分", "秒"].map((unit, i) => {
        const max = i ? 59 : after ? 99 : 23;
        const accept = (digits: string) => {
          advanced.current = -1;
          // A leading 8 can only mean 08 in the minute/second fields.
          const final =
            digits.length === 2 ||
            (digits.length === 1 && +digits > Math.floor(max / 10));
          update(i, final ? pad(+digits) : digits);
          if (final && +digits <= max && i < 2)
            queueMicrotask(() => {
              focus(i + 1);
              advanced.current = i + 1;
            });
          else if (final) queueMicrotask(() => refs.current[i]?.select());
        };
        return (
          <label key={unit}>
            <input
              aria-label={prefix + unit}
              autoComplete="off"
              spellCheck={false}
              inputMode="numeric"
              maxLength={2}
              value={value[i]}
              placeholder="00"
              aria-invalid={!value[i] || +value[i] > max}
              ref={(el) => {
                refs.current[i] = el;
              }}
              onMouseDown={selectNumber}
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => {
                advanced.current = -1;
                e.currentTarget.select();
              }}
              onBlur={(e) => {
                advanced.current = -1;
                if (e.currentTarget.value.length === 1)
                  update(i, pad(+e.currentTarget.value));
              }}
              onChange={(e) =>
                accept(
                  e.target.value
                    .normalize("NFKC")
                    .replace(/\D/g, "")
                    .slice(0, 2),
                )
              }
              onKeyDown={(e) => {
                if (
                  e.ctrlKey ||
                  e.metaKey ||
                  e.altKey ||
                  e.nativeEvent.isComposing
                )
                  return;
                const el = e.currentTarget;
                if (
                  (e.key === ":" || e.key === "：") &&
                  advanced.current === i
                ) {
                  e.preventDefault();
                  advanced.current = -1;
                  return;
                }
                if (e.key !== "Shift") advanced.current = -1;
                const delta =
                  e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
                if (delta) {
                  e.preventDefault();
                  update(i, pad((+value[i] + delta + max + 1) % (max + 1)));
                  queueMicrotask(() => el.select());
                  return;
                }
                if (
                  e.key === "ArrowLeft" ||
                  e.key === "ArrowRight" ||
                  e.key === ":" ||
                  e.key === "：" ||
                  e.key === "Enter"
                ) {
                  e.preventDefault();
                  if (e.key === "ArrowLeft") focus(i - 1);
                  else if (i < 2) focus(i + 1);
                  else el.blur();
                  return;
                }
                if (
                  e.key === "Backspace" &&
                  i > 0 &&
                  el.selectionStart === 0 &&
                  el.selectionEnd === 0
                ) {
                  e.preventDefault();
                  focus(i - 1);
                  return;
                }
                if (
                  /^\d$/.test(e.key) &&
                  value[i].length === 2 &&
                  el.selectionStart === el.selectionEnd
                ) {
                  e.preventDefault();
                  accept(e.key);
                } else if (
                  e.key.length === 1 &&
                  !/^\d$/.test(e.key.normalize("NFKC"))
                )
                  e.preventDefault();
              }}
              onPaste={(e) => {
                e.preventDefault();
                const raw = e.clipboardData
                  .getData("text")
                  .normalize("NFKC")
                  .trim();
                const all = parsePaste(raw);
                if (all) {
                  onChange(all);
                  queueMicrotask(() => refs.current[i]?.select());
                } else if (/^\d{1,2}$/.test(raw)) accept(raw);
              }}
            />
            {!prefix && <span>{unit}</span>}
          </label>
        );
      })}
    </div>
  );
}

export function Calendar({
  date,
  today,
  tomorrow,
  change,
  prefix = "",
}: {
  date: string;
  today: string;
  tomorrow: string;
  change: (key: string) => void;
  prefix?: string;
}) {
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => new Date(date + "T12:00:00"));
  const trigger = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (open && !el?.open) el?.showModal();
    else if (!open && el?.open) el.close();
  }, [open]);
  const month = cursor.getMonth(),
    year = cursor.getFullYear(),
    first = new Date(year, month, 1);
  const custom = date !== today && date !== tomorrow;
  const shortDate = date
    .slice(date.slice(0, 4) === today.slice(0, 4) ? 5 : 2)
    .replaceAll("-", "/");
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const choose = (key: string) => {
    change(key);
    close();
  };
  const quick = (
    <>
      <button aria-pressed={date === today} onClick={() => choose(today)}>
        今天
      </button>
      <button aria-pressed={date === tomorrow} onClick={() => choose(tomorrow)}>
        明天
      </button>
    </>
  );
  return (
    <div className={"dates" + (prefix ? " day-trigger" : "")}>
      {!prefix && quick}
      <button
        aria-label={prefix + "选择日期"}
        title={date}
        aria-expanded={open}
        aria-pressed={custom}
        ref={trigger}
        onClick={() => {
          setCursor(new Date(date + "T12:00:00"));
          setOpen(true);
        }}
      >
        {prefix ? (
          <>
            {date === today ? "今天" : date === tomorrow ? "明天" : shortDate}
            <ChevronDown size={12} />
          </>
        ) : (
          <>
            <CalendarDays size={16} />
            {custom && shortDate}
          </>
        )}
      </button>
      <dialog
        className="calendar"
        ref={dialog}
        aria-label={prefix + "日历"}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClick={(e) => {
          if (e.target === dialog.current) {
            const b = e.currentTarget.getBoundingClientRect();
            if (
              e.clientX < b.left ||
              e.clientX > b.right ||
              e.clientY < b.top ||
              e.clientY > b.bottom
            )
              close();
          }
        }}
      >
        {open && (
          <>
            <div className="calendar-quick">
              {quick}
              <button aria-label="关闭日历" onClick={close}>
                <X />
              </button>
            </div>
            <div>
              <button
                aria-label="上个月"
                onClick={() => setCursor(new Date(year, month - 1, 1))}
              >
                <ChevronLeft />
              </button>
              <b>
                {year} 年 {month + 1} 月
              </b>
              <button
                aria-label="下个月"
                onClick={() => setCursor(new Date(year, month + 1, 1))}
              >
                <ChevronRight />
              </button>
            </div>
            <section>
              {Array.from("日一二三四五六").map((x) => (
                <span key={x}>{x}</span>
              ))}
              {Array.from(
                {
                  length:
                    first.getDay() + new Date(year, month + 1, 0).getDate(),
                },
                (_, i) => {
                  const day = i + 1 - first.getDay(),
                    key = dateKey(new Date(year, month, day));
                  return day <= 0 ? (
                    <i key={i} />
                  ) : (
                    <button
                      key={i}
                      aria-label={key}
                      disabled={key < today}
                      aria-pressed={date === key}
                      onClick={() => choose(key)}
                    >
                      {day}
                    </button>
                  );
                },
              )}
            </section>
          </>
        )}
      </dialog>
    </div>
  );
}
