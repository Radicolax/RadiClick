import { AlertTriangle, Check, OctagonPause, Timer } from "lucide-react";
import {
  clock,
  coords,
  dateKey,
  errors,
  remaining,
  type Snapshot,
  active,
} from "../bridge/model";

export function Progress({ s, ms }: { s: Snapshot; ms: number }) {
  const running = active(s),
    success = s.phase === "sent",
    partial = s.code === "CancelledRemaining",
    unknown = s.phase === "uncertain";
  const total = s.totalCount ?? s.targets.length,
    n = s.targets.length,
    split = (s.timings?.length ?? 0) > 1;
  const index = s.pointIndex ?? Math.min(s.sentCount, n - 1),
    p = s.targets[index];
  const count = s.counts?.[index] ?? 1;
  const when = new Date(
    (running ? s.nextUtcMs : undefined) ?? s.targetUtcMs ?? 0,
  );
  const rest = remaining(ms);
  const message = s.code ? errors[s.code] : "";
  const mode =
    n > 1
      ? split
        ? "分别定时"
        : "依次点击"
      : total === 1
        ? "鼠标左键 · 单击一次"
        : "同一位置";
  const repeat = total > 1 && s.intervalMs > 0;
  const random = repeat && s.maxIntervalMs != null;
  return (
    <section className="progress">
      {running ? (
        <div className="countdown">
          <strong>
            <Timer size={17} />
            {s.sentCount ? "距离下一次点击还有" : "距离点击还有"}
          </strong>
          <div aria-live="off" className={rest.length > 8 ? "long" : ""}>
            {rest}
          </div>
          <span>
            {total > 1
              ? "已发送 " + s.sentCount + " / " + total + " 次"
              : "可最小化窗口，计时会继续"}
          </span>
          {total > 1 && (
            <progress value={s.sentCount} max={total} aria-label="已发送次数" />
          )}
        </div>
      ) : (
        <div className={"outcome " + (success ? "" : "warn")}>
          <i>
            {success ? (
              <Check />
            ) : partial ? (
              <OctagonPause />
            ) : (
              <AlertTriangle />
            )}
          </i>
          <h2>
            {unknown
              ? "发送结果未知"
              : success
                ? "已发送 " + total + " 次点击"
                : s.sentCount
                  ? "已发送 " + s.sentCount + " / " + total
                  : "未点击"}
          </h2>
          <p>
            {success
              ? "请在目标应用中确认结果。"
              : (n > 1 && !partial ? "位置 " + (index + 1) + "，" : "") +
                message}
          </p>
          {unknown && total > 1 && (
            <span>
              此前已发送 {s.sentCount} / {total}
            </span>
          )}
        </div>
      )}
      <dl>
        <div>
          <dt>
            {total === 1 ? "执行时间" : running ? "下次点击" : "计划开始"}
          </dt>
          <dd>
            {dateKey(when)}　{clock(when)}
          </dd>
        </div>
        <div>
          <dt>{n > 1 ? "位置 " + (index + 1) : "点击位置"}</dt>
          <dd title={p?.appLabel}>
            {p?.appLabel}　{p && coords(p)}
          </dd>
        </div>
        {running && count > 1 && (
          <div>
            <dt>此位置</dt>
            <dd>
              第 {(s.sentHere ?? 0) + 1} / {count} 次
            </dd>
          </div>
        )}
        <div>
          <dt>执行方式</dt>
          <dd>
            {mode}
            {repeat && !random
              ? " · " + (split ? "同点" : "") + "间隔 " + s.intervalMs + " 毫秒"
              : ""}
          </dd>
        </div>
        {random && (
          <div className="random-progress">
            <dt>{split ? "同点随机间隔" : "随机间隔"}</dt>
            <dd>
              {s.intervalMs}–{s.maxIntervalMs} 毫秒
              {running && s.sampledIntervalMs != null && (
                <span>本次 {s.sampledIntervalMs} 毫秒</span>
              )}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
