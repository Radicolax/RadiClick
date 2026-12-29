import { useCallback, useEffect, useRef, useState } from "react";
import {
  Clock3,
  Timer,
  Info,
  CircleAlert,
  Play,
  ListOrdered,
  CalendarClock,
  Square,
  ShieldCheck,
  Power,
} from "lucide-react";
import { defaultInterval, readInterval } from "./bridge/interval";
import { useGlassLight } from "./components/Glass";
import { Segment } from "./components/Segment";
import { Calendar, TimeFields } from "./components/Time";
import { Positions } from "./components/Positions";
import { Progress } from "./components/Progress";
import { send, subscribe, fit, desktop } from "./bridge/desktop";
import {
  active,
  clock,
  dateKey,
  done,
  duration,
  empty,
  errors,
  nextHour,
  parts,
  tomorrow,
  validate,
  requestId,
  type Parts,
  type Snapshot,
} from "./bridge/model";

import {
  asWhen,
  checkRows,
  makeRows,
  toTiming,
  transfer,
  validCount,
  type Settings,
  type Setting,
} from "./bridge/planner";

export default function App() {
  useGlassLight();
  const [preset, setPreset] = useState<number | null>(null);
  const [s, setS] = useState(empty),
    latest = useRef(empty);
  const [now, setNow] = useState(() => new Date()),
    [form, setForm] = useState(() => nextHour(new Date()));
  const [delay, setDelay] = useState<Parts>(["00", "00", "05"]);
  const [after, setAfter] = useState(false),
    [multi, setMulti] = useState(false),
    [interval, updateInterval] = useState(defaultInterval);
  const [individual, setIndividual] = useState(false);
  const [settings, setSettings] = useState<Settings>({});
  const [error, setError] = useState(""),
    [sheet, setSheet] = useState<"access" | "quit" | null>(null);
  const [pending, setPending] = useState(false),
    busy = useRef(false),
    dialog = useRef<HTMLDialogElement>(null);
  const end = useRef(0),
    [left, setLeft] = useState(0);
  const started = useRef(-1000),
    permission = useRef(false);
  const today = dateKey(now),
    next = tomorrow(now),
    time = after ? delay : form.time;
  const running = active(s),
    finished = done(s),
    editing = !running && !finished,
    locked = pending || s.phase === "preparing" || s.phase === "picking";
  const separate = multi && individual;
  const gap = readInterval(interval);
  const longest = gap.max ?? gap.min;
  const rows = makeRows(s.draft, settings, form, delay, longest);
  const firstCount = rows[0]?.count ?? settings[""]?.count ?? "1";
  const counts = multi ? rows.map((r) => r.count) : [firstCount];
  const needsGap = counts.some((c) => +c > 1) || (multi && !separate);
  const total = counts.reduce((n, c) => n + Number(c), 0);
  const badCount = counts.findIndex((c) => !validCount(c));
  const problem = checkRows(rows, after, longest, now);
  const gapFault = needsGap && gap.error;
  const fault =
    badCount >= 0
      ? "InvalidCount"
      : gapFault
        ? gapFault
        : separate
          ? problem.code
          : validate(time, after, form.date, now, false, "");
  const invalid =
    badCount >= 0 ? badCount : separate && !gapFault ? problem.index : -1;
  const enough = s.draft.length >= (multi ? 2 : 1);
  const ready = !fault && enough && !locked && s.revision >= 0;
  const displayed = fault || error;
  const text =
    fault === "ScheduleConflict"
      ? "位置 " +
        (problem.other! + 1) +
        " 与 " +
        (problem.index + 1) +
        (gap.max && needsGap && +rows[problem.other!].count > 1
          ? " 时间冲突，请缩短最长间隔或拉开时间"
          : " 时间冲突，请拉开间隔")
      : (multi && invalid >= 0 ? "位置 " + (invalid + 1) + " · " : "") +
        (errors[displayed] || (displayed ? "操作未完成，请重试" : ""));
  const changeRow = (id: string, v: Partial<Setting>) => {
    setError("");
    setSettings((old) => ({
      ...old,
      [id]: { ...(old[id] ?? { count: "1" }), ...v },
    }));
  };
  useEffect(() => {
    // Freeze each suggested time only once. Editing another row never shifts it.
    if (!separate || !s.draft.length) return;
    setSettings((prev) => {
      if (s.draft.every((p) => prev[p.pickId]?.at && prev[p.pickId]?.delay))
        return prev;
      const out = { ...prev };
      for (const { id, count, at, delay: wait } of makeRows(
        s.draft,
        prev,
        form,
        delay,
        longest,
      ))
        out[id] = { count, at, delay: wait };
      return out;
    });
  }, [s.draft, separate, form, delay, longest]);
  const status = running
    ? s.phase === "armed"
      ? "等待中"
      : "复核中"
    : finished
      ? (
          {
            sent: "已发送",
            skipped: s.code === "CancelledRemaining" ? "已停止" : "已跳过",
            uncertain: "待确认",
            failed: "未发送",
          } as Record<string, string>
        )[s.phase]
      : "";
  const fail = useCallback((e: unknown) => {
    const code = String(e);
    if (code === "AccessRequired") {
      permission.current = true;
      setSheet("access");
    } else setError(errors[code] ? code : "Disconnected");
  }, []);
  const receive = useCallback(
    (v: Snapshot, refresh = false) => {
      const old = latest.current;
      if (
        v.revision < old.revision ||
        (!refresh && v.revision === old.revision)
      )
        return;
      latest.current = v;
      setS(v);
      if (v.revision > old.revision) {
        setError("");
        if (v.code && !done(v)) fail(v.code);
        if (done(v) || v.phase === "cancelled") setSheet(null);
        if (
          v.draft.length !== old.draft.length ||
          v.draft.some((p, i) => old.draft[i]?.pickId !== p.pickId)
        )
          setSettings((prev) => transfer(old.draft, v.draft, prev));
        if (old.revision < 0) {
          setMulti(v.targets.length > 1 || (!v.timing && v.draft.length > 1));
          setIndividual((v.timings?.length ?? 0) > 1);
          if (v.targets.length && v.counts) {
            setSettings((prev) => {
              const out = { ...prev };
              v.targets.forEach((p, i) => {
                const timing = v.timings?.[i];
                const row: Setting = { count: String(v.counts?.[i] ?? 1) };
                if ((v.timings?.length ?? 0) > 1) {
                  if (timing?.kind === "after")
                    row.delay = parts(timing.durationMs / 1000);
                  if (timing?.kind === "at")
                    row.at = {
                      date: timing.localDate,
                      time: timing.localTime.split(":") as Parts,
                    };
                }
                out[p.pickId] = row;
              });
              return out;
            });
          }
          if (v.intervalMs) {
            const fixed = String(v.intervalMs);
            updateInterval(
              v.maxIntervalMs == null
                ? { fixed, random: false }
                : {
                    fixed,
                    random: true,
                    range: [fixed, String(v.maxIntervalMs)],
                  },
            );
          }
          if (v.timing?.kind === "after") {
            setAfter(true);
            setDelay(parts(v.timing.durationMs / 1000));
          }
          if (v.timing?.kind === "at")
            setForm({
              date: v.timing.localDate,
              time: v.timing.localTime.split(":") as Parts,
            });
        }
      }
      if (active(v)) {
        end.current = performance.now() + (v.remainingMs ?? 0);
        setLeft(v.remainingMs ?? 0);
      }
    },
    [fail],
  );
  useEffect(
    () =>
      subscribe(
        receive,
        () => {
          if (active(latest.current)) setSheet("quit");
        },
        () => fail("Disconnected"),
      ),
    [fail, receive],
  );
  const refresh = useCallback(async () => {
    if (!desktop) return;
    try {
      const v = await send<Snapshot>("get_snapshot");
      receive(v, true);
      if (permission.current && (await send<boolean>("check_access"))) {
        permission.current = false;
        setSheet(null);
        setError("");
      }
    } catch (e) {
      fail(e);
    }
  }, [fail, receive]);
  useEffect(() => {
    const focus = () => {
      setNow(new Date());
      void refresh();
    };
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => {
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [refresh]);
  useEffect(() => {
    if (finished) return;
    const id = window.setInterval(
      () => {
        setNow(new Date());
        if (running) setLeft(Math.max(0, end.current - performance.now()));
      },
      running ? 200 : 1000,
    );
    return () => window.clearInterval(id);
  }, [running, finished]);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(id);
  }, [running, refresh]);
  const run = useCallback(
    async (cmd: string, args?: Record<string, unknown>) => {
      if (busy.current) return;
      busy.current = true;
      setPending(true);
      setError("");
      try {
        receive(await send<Snapshot>(cmd, args));
      } catch (e) {
        fail(e);
        if (String(e) === "TooLate" || String(e) === "StaleTask")
          void refresh();
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [fail, receive, refresh],
  );
  const cancel = useCallback(() => {
    if (active(latest.current))
      void run("cancel_task", { taskId: latest.current.taskId });
  }, [run]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sheet && !e.repeat) cancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [sheet, cancel]);
  useEffect(() => {
    const el = dialog.current;
    if (sheet && el && !el.open) el.showModal();
    else if (!sheet && el?.open) el.close();
  }, [sheet]);
  const content = useRef<HTMLDivElement>(null),
    bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const body = content.current,
      footer = bar.current;
    if (!body || !footer || typeof ResizeObserver === "undefined") return;
    const update = () => {
      if (document.hidden || latest.current.phase === "picking") return;
      const css = getComputedStyle(footer.parentElement!);
      const h =
        Math.ceil(
          body.getBoundingClientRect().height +
            footer.getBoundingClientRect().height +
            parseFloat(css.paddingTop) +
            parseFloat(css.paddingBottom),
        ) + 3;
      void fit(
        Math.min(Math.max(514, h), (screen.availHeight || 850) - 64),
      ).catch(() => {});
    };
    const observer = new ResizeObserver(update);
    observer.observe(body);
    observer.observe(footer);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  useEffect(() => {
    const scroll = content.current?.parentElement;
    if (scroll) scroll.scrollTop = 0;
  }, [editing, multi, separate]);
  const start = () => {
    if (!ready || busy.current) return;
    const timings = separate
      ? rows.map((r) =>
          toTiming(after ? r.delay : r.at.time, r.at.date, after, s.systemZone),
        )
      : [toTiming(time, form.date, after, s.systemZone)];
    started.current = performance.now();
    void run("arm_task", {
      request: {
        requestId: requestId(),
        pickIds: (multi ? s.draft : s.draft.slice(0, 1)).map((p) => p.pickId),
        intervalMs: needsGap ? +gap.min : 0,
        ...(needsGap && gap.max !== undefined
          ? { maxIntervalMs: +gap.max }
          : {}),
        counts: counts.map(Number),
        timings,
      },
    });
  };
  const pick = (replace?: string) =>
    void run("begin_pick", { replace: replace ?? null });
  const changeDate = (date: string) => {
    setPreset(null);
    setForm((f) => ({ ...f, date }));
    setError("");
  };
  const reset = () => {
    setNow(new Date());
    setForm(nextHour(new Date()));
    setDelay(["00", "00", "05"]);
    setAfter(false);
    setPreset(null);
    setMulti(false);
    setIndividual(false);
    setSettings({});
    updateInterval(defaultInterval);
    void run("reset_draft");
  };
  const eta = new Date(+now + duration(time) * 1000);
  const issue = finished && s.phase !== "sent";
  const hint = !enough
    ? multi
      ? "请选取至少两个不同的位置。"
      : "请保持电脑唤醒、屏幕解锁，目标位置不变。"
    : separate
      ? (rows.length <= 6
          ? "执行顺序 " + problem.order.map((o) => o.i + 1).join(" → ")
          : "按时间先后执行") +
        "　·　共 " +
        total +
        " 次"
      : multi
        ? "按列表顺序点击　·　共 " + total + " 次"
        : total > 1
          ? "同一位置点击 " +
            total +
            " 次，" +
            (gap.max
              ? "随机间隔 " + gap.min + "–" + gap.max
              : "间隔 " + gap.min) +
            " 毫秒"
          : "请保持电脑唤醒、屏幕解锁，目标位置不变。";
  const correctDate = () => {
    if (separate && invalid >= 0) {
      const r = rows[invalid];
      changeRow(r.id, { at: { ...r.at, date: next } });
    } else changeDate(next);
  };
  return (
    <main className={editing ? "editor" : "task"}>
      <div className="scroll">
        <div ref={content} className="content">
          <header>
            <h1>定时点击</h1>
            {editing ? (
              <div inert={locked}>
                <Segment
                  small
                  label="位置模式"
                  value={multi}
                  options={["单点", "多点"]}
                  onChange={(v) => {
                    setMulti(v);
                    setError("");
                  }}
                />
              </div>
            ) : (
              <span
                role="status"
                className={"status " + (issue ? "issue" : "on")}
              >
                <i />
                {status}
              </span>
            )}
          </header>
          {editing ? (
            <fieldset disabled={locked} inert={locked}>
              <Segment
                label="时间模式"
                value={after}
                options={[
                  <>
                    <Clock3 size={15} />
                    指定时刻
                  </>,
                  <>
                    <Timer size={15} />
                    倒计时
                  </>,
                ]}
                onChange={(v) => {
                  setAfter(v);
                  setError("");
                }}
              />
              {multi && (
                <div className="line strategy">
                  <h2>
                    {separate ? <CalendarClock /> : <ListOrdered />}执行方式
                  </h2>
                  <Segment
                    small
                    label="执行方式"
                    value={individual}
                    options={["依次点击", "分别定时"]}
                    onChange={(v) => {
                      setIndividual(v);
                      setError("");
                    }}
                  />
                </div>
              )}
              {separate ? (
                <div className="line split-note">
                  <span>
                    {after ? "所有倒计时同时开始" : "按各位置设定的时刻执行"}
                  </span>
                  <span>现在 {clock(now)}</span>
                </div>
              ) : (
                <>
                  <div className="line schedule">
                    <h2>
                      {after
                        ? "等待时长"
                        : multi
                          ? "首个位置的时间"
                          : "执行时间"}
                    </h2>
                    {after ? (
                      <span>
                        预计{" "}
                        {dateKey(eta) !== today
                          ? dateKey(eta).slice(5) + " "
                          : ""}
                        {clock(eta)}
                      </span>
                    ) : (
                      <Calendar
                        date={form.date}
                        today={today}
                        tomorrow={next}
                        change={changeDate}
                      />
                    )}
                  </div>
                  <TimeFields
                    value={time}
                    after={after}
                    onChange={(v) => {
                      setError("");
                      if (after) setDelay(v);
                      else {
                        setPreset(null);
                        setForm((f) => ({ ...f, time: v }));
                      }
                    }}
                  />
                  <div className="line sub">
                    <div className="presets">
                      {(after ? [5, 30, 60] : [60, 300, 900]).map((sec) => (
                        <button
                          key={sec}
                          aria-pressed={
                            after
                              ? time.every(
                                  (v, i) => !!v && +v <= (i ? 59 : 99),
                                ) && duration(time) === sec
                              : preset === sec && fault !== "PastTime"
                          }
                          onClick={() => {
                            setError("");
                            if (after) setDelay(parts(sec));
                            else {
                              setPreset(sec);
                              setForm(
                                asWhen(new Date(Date.now() + sec * 1000)),
                              );
                            }
                          }}
                        >
                          {sec < 60 ? sec + " 秒" : sec / 60 + " 分钟"}
                          {after ? "" : "后"}
                        </button>
                      ))}
                    </div>
                    <span>现在 {clock(now)}</span>
                  </div>
                </>
              )}
              <Positions
                items={s.draft}
                multi={multi}
                separate={separate}
                after={after}
                today={today}
                tomorrow={next}
                rows={rows}
                change={changeRow}
                singleCount={firstCount}
                invalid={invalid}
                needsGap={needsGap}
                pick={pick}
                edit={(p) =>
                  void run("edit_picks", { pickIds: p.map((x) => x.pickId) })
                }
                interval={interval}
                setInterval={(v) => {
                  updateInterval(v);
                  setError("");
                }}
              />
            </fieldset>
          ) : (
            <Progress s={s} ms={left} />
          )}
        </div>
      </div>
      <footer ref={bar}>
        {editing && (
          <div
            className={"hint " + (text ? "error" : "")}
            role={text ? "alert" : undefined}
          >
            {text ? <CircleAlert /> : <Info />}
            <span>{text || hint}</span>
            {displayed === "PastTime" && (
              <button onClick={correctDate}>改到明天</button>
            )}
            {displayed === "Disconnected" && (
              <button onClick={() => void refresh()}>重试</button>
            )}
          </div>
        )}
        {running && (
          <div className="hint">
            <Info />
            请保持屏幕解锁，执行时松开鼠标和修饰键。
          </div>
        )}
        {editing ? (
          <button
            className="primary"
            disabled={!ready}
            onClick={start}
            key="action"
          >
            <Play fill="currentColor" />
            {s.phase === "preparing"
              ? "正在复核位置…"
              : s.phase === "picking"
                ? "正在选取…"
                : after
                  ? "开始倒计时"
                  : "开始定时"}
          </button>
        ) : running ? (
          <button
            className="primary cancel"
            key="action"
            disabled={pending}
            onClick={(e) => {
              if (e.detail > 1 && performance.now() - started.current < 600)
                return;
              cancel();
            }}
          >
            <Square fill="currentColor" />
            {s.sentCount
              ? "取消后续点击"
              : s.timing?.kind === "after"
                ? "取消倒计时"
                : "取消定时"}
          </button>
        ) : (
          <button
            className="primary"
            key="reset"
            disabled={pending}
            onClick={reset}
          >
            重新设置
          </button>
        )}
      </footer>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          setSheet(null);
        }}
        aria-labelledby="question"
      >
        {sheet === "access" ? (
          <>
            <ShieldCheck />
            <h2 id="question">允许 RadiClick 使用辅助功能</h2>
            <p>
              辅助功能用于识别目标窗口和发送鼠标点击。请在「系统设置 →
              隐私与安全性 → 辅助功能」中开启
              RadiClick。如更新后仍有提示，请移除旧条目，再添加当前应用。
            </p>
            <div>
              <button onClick={() => setSheet(null)}>稍后</button>
              <button onClick={() => void refresh()}>再次检查</button>
              <button
                className="primary"
                onClick={() => void send("request_access").catch(fail)}
              >
                打开系统设置
              </button>
            </div>
          </>
        ) : sheet === "quit" ? (
          <>
            <Power />
            <h2 id="question">取消定时并退出？</h2>
            <p>
              退出后将停止剩余点击。计时仍在继续，如需保留任务，请最小化窗口。
            </p>
            <div>
              <button onClick={() => setSheet(null)}>继续等待</button>
              <button
                className="primary"
                onClick={() =>
                  void send("quit_task", { taskId: s.taskId }).catch(
                    () => void refresh(),
                  )
                }
              >
                取消并退出
              </button>
            </div>
          </>
        ) : null}
      </dialog>
    </main>
  );
}
