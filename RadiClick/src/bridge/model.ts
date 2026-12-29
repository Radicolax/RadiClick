export type Point = {
  pickId: string;
  displayLabel: string;
  appLabel: string;
  x: number;
  y: number;
  unit: "winPhysicalPx" | "quartzGlobal";
};
export type Timing =
  | { kind: "at"; localDate: string; localTime: string; expectedZone: string }
  | { kind: "after"; durationMs: number };
export type Snapshot = {
  revision: number;
  phase:
    | "editing"
    | "picking"
    | "preparing"
    | "armed"
    | "checking"
    | "dispatching"
    | "cancelled"
    | "sent"
    | "skipped"
    | "failed"
    | "uncertain";
  systemZone: string;
  draft: Point[];
  targets: Point[];
  taskId?: string;
  sentCount: number;
  targetUtcMs?: number;
  timing?: Timing;
  timings?: Timing[];
  counts?: number[];
  pointIndex?: number;
  sentHere?: number;
  totalCount?: number;
  nextUtcMs?: number;
  intervalMs: number;
  maxIntervalMs?: number | null;
  sampledIntervalMs?: number | null;
  remainingMs?: number;
  code?: string;
  submittedUtcMs?: number;
};
export const empty: Snapshot = {
  revision: -1,
  phase: "editing",
  systemZone: "",
  draft: [],
  targets: [],
  sentCount: 0,
  intervalMs: 0,
};
export const active = (s: Snapshot) =>
  ["armed", "checking", "dispatching"].includes(s.phase);
export const done = (s: Snapshot) =>
  ["sent", "skipped", "failed", "uncertain"].includes(s.phase);
export const pad = (v: number) => String(v).padStart(2, "0");
export const dateKey = (d: Date) =>
  [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
export const clock = (d: Date) =>
  [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(":");
export function tomorrow(n: Date) {
  const d = new Date(n);
  d.setDate(d.getDate() + 1);
  return dateKey(d);
}
export const coords = (p: Point) =>
  `X ${Math.round(p.x)}　Y ${Math.round(p.y)}`;
export type Parts = [string, string, string];
export function parts(seconds: number): Parts {
  return [
    pad(Math.floor(seconds / 3600)),
    pad(Math.floor(seconds / 60) % 60),
    pad(seconds % 60),
  ];
}
export function nextHour(n: Date) {
  const d = new Date(n);
  d.setHours(n.getHours() + 1, 0, 0, 0);
  if (+d - +n < 10000) d.setHours(d.getHours() + 1);
  return { date: dateKey(d), time: [pad(d.getHours()), "00", "00"] as Parts };
}
export const duration = (t: Parts) =>
  Number(t[0]) * 3600 + Number(t[1]) * 60 + Number(t[2]);
export const format = (t: Parts) => t.map((v) => pad(+v)).join(":");
export function remaining(ms: number) {
  const secs = Math.max(0, Math.ceil(ms / 1000)),
    days = Math.floor(secs / 86400);
  return (days ? days + " 天 " : "") + format(parts(secs % 86400));
}
export function validate(
  t: Parts,
  after: boolean,
  date: string,
  now: Date,
  multi: boolean,
  interval: string,
) {
  if (t.some((v, i) => !/^\d{1,2}$/.test(v) || +v > (i ? 59 : after ? 99 : 23)))
    return "BadFields";
  if (after && !duration(t)) return "InvalidDuration";
  if (!after && date + "T" + format(t) <= dateKey(now) + "T" + clock(now))
    return "PastTime";
  if (
    multi &&
    (!/^\d+$/.test(interval) || +interval < 100 || +interval > 60000)
  )
    return "InvalidInterval";
  return "";
}
export const errors: Record<string, string> = {
  BadFields: "请检查时、分、秒的数值",
  PastTime: "这个时间已经过了",
  InvalidCount: "每个位置可点击 1 至 999 次",
  ScheduleConflict: "时间冲突，请拉开两个位置的执行时间",
  InvalidDuration: "等待时长应为 1 秒至 99:59:59",
  InvalidInterval: "间隔应为 100 至 60,000 的整数毫秒",
  InvalidIntervalRange: "最长间隔需大于最短间隔",
  InvalidTime: "这个当地时间不存在，请另选时间",
  AmbiguousTime: "夏令时切换使这个时刻重复，请另选时间",
  UnknownZone: "无法识别系统时区，请检查日期与时间设置",
  ClockChanged: "系统时间或时区有变，请重新设时",
  AccessRequired: "请允许 RadiClick 使用辅助功能",
  CaptureUnavailable: "无法安全选点，请回到普通桌面再试",
  LayoutChanged: "显示器布局已更改，请重新选取位置",
  SpaceChanged: "已切换桌面，请重新选取位置",
  TargetUnknown: "无法确认目标，请在普通应用窗口内重选",
  TargetChanged: "目标被遮挡或已移动，请恢复窗口并重选",
  SessionUnavailable: "电脑已休眠或桌面不可用，请解锁后重新设置",
  UserBusy: "请松开鼠标和修饰键，再重新设置",
  Missed: "已错过执行时间，请重新设时",
  InputRejected: "系统未接收点击，请检查目标权限",
  PartialInput: "无法确认完整发送，请先检查目标应用。不会自动重试。",
  TooLate: "点击已经开始发送",
  CancelledRemaining: "已取消后续点击",
  InvalidPick: "位置已失效，请重新选取",
  Duplicate: "这个位置已选过，请选择其他位置",
  Busy: "正在处理上一项操作",
  StaleTask: "任务状态已更新",
  DuplicateRequest: "已收到这次请求",
  Offline: "请通过 RadiClick 桌面应用选取位置",
  Disconnected: "无法连接桌面服务，请重新打开应用",
};

// WebKit can withhold randomUUID for local custom URL schemes.
export function requestId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (byte, i) =>
      ([4, 6, 8, 10].includes(i) ? "-" : "") +
      byte.toString(16).padStart(2, "0"),
  ).join("");
}
