import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  empty,
  format,
  nextHour,
  remaining,
  validate,
  type Point,
  type Snapshot,
  type Timing,
} from "./bridge/model";
import App from "./App";

const bridge = vi.hoisted(() => ({
  desktop: true,
  fit: vi.fn(async () => {}),
  send: vi.fn(),
  subscribe: vi.fn(),
}));
vi.mock("./bridge/desktop", () => bridge);
let state: Snapshot, push: (s: Snapshot) => void, close: () => void;
let request: {
  timings: Timing[];
  counts: number[];
  pickIds: string[];
  intervalMs: number;
  maxIntervalMs?: number;
  requestId: string;
};
const point = (i: number): Point => ({
  pickId: String(i),
  x: -100 * i,
  y: 80,
  appLabel: "Test",
  displayLabel: "显示器 1",
  unit: "quartzGlobal",
});
const tick = (data: Partial<Snapshot>) =>
  (state = { ...state, ...data, revision: state.revision + 1 });
const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
async function click(name: string) {
  await act(async () => {
    fireEvent.click(button(name));
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  state = { ...empty, revision: 0, systemZone: "Asia/Shanghai" };
  bridge.subscribe.mockImplementation((receive, quit) => {
    push = receive;
    close = quit;
    receive(state);
    return () => {};
  });
  bridge.send.mockImplementation(async (cmd, data) => {
    switch (cmd) {
      case "begin_pick":
        return tick({
          draft: data.replace
            ? state.draft.map((p) =>
                p.pickId === data.replace ? point(100) : p,
              )
            : [...state.draft, point(state.draft.length + 1)],
        });
      case "edit_picks":
        return tick({
          draft: data.pickIds.map((id: string) =>
            state.draft.find((p) => p.pickId === id),
          ),
        });
      case "arm_task": {
        request = data.request;
        return tick({
          phase: "armed",
          taskId: "ready",
          timing: request.timings[0],
          timings: request.timings,
          counts: request.counts,
          totalCount: request.counts.reduce((a, b) => a + b, 0),
          targets: state.draft.slice(0, request.pickIds.length),
          intervalMs: request.intervalMs,
          maxIntervalMs: request.maxIntervalMs,
          remainingMs: 5000,
          targetUtcMs: Date.now() + 5000,
        });
      }
      case "cancel_task":
        return tick({ phase: "cancelled" });
      case "reset_draft":
        return tick({ phase: "editing", draft: [], targets: [] });
      default:
        return state;
    }
  });
});
afterEach(cleanup);

describe("time editing", () => {
  it("keeps calendar dates at midnight, including year rollover", () => {
    const t = nextHour(new Date(2026, 11, 31, 23, 59, 55));
    expect(t).toEqual({ date: "2027-01-01", time: ["01", "00", "00"] });
    expect(format(nextHour(new Date(2026, 11, 31, 23, 59, 50)).time)).toBe(
      "00:00:00",
    );
    expect(remaining(86400001)).toBe("1 天 00:00:01");
    expect(remaining(1)).toBe("00:00:01");
  });
  it("validates elapsed time, time fields, zero and interval bounds", () => {
    const n = new Date(2026, 11, 28, 14, 0, 0);
    expect(
      validate(["14", "00", "00"], false, "2026-12-28", n, false, "0"),
    ).toBe("PastTime");
    expect(
      validate(["24", "00", "00"], false, "2026-12-29", n, false, "0"),
    ).toBe("BadFields");
    expect(validate(["00", "00", "00"], true, "", n, false, "0")).toBe(
      "InvalidDuration",
    );
    for (const gap of ["99", "60001", "2.2", ""])
      expect(validate(["99", "59", "59"], true, "", n, true, gap)).toBe(
        "InvalidInterval",
      );
    for (const gap of ["100", "60000"])
      expect(validate(["99", "59", "59"], true, "", n, true, gap)).toBe("");
  });
  it("supports paste, correction to tomorrow and independent drafts", async () => {
    render(<App />);
    fireEvent.paste(screen.getByLabelText("时"), {
      clipboardData: { getData: () => "00:00" },
    });
    await click("改到明天");
    await click("倒计时");
    expect((screen.getByLabelText("秒") as HTMLInputElement).value).toBe("05");
    fireEvent.keyDown(screen.getByLabelText("秒"), { key: "ArrowUp" });
    await click("指定时刻");
    expect((screen.getByLabelText("秒") as HTMLInputElement).value).toBe("00");
    await click("倒计时");
    expect((screen.getByLabelText("秒") as HTMLInputElement).value).toBe("06");
  });
  it("moves focus after the second digit", async () => {
    render(<App />);
    fireEvent.change(screen.getByLabelText("时"), { target: { value: "13" } });
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("分")),
    );
    expect((screen.getByLabelText("时") as HTMLInputElement).value).toBe("13");
  });
});
describe("native protocol", () => {
  for (const after of [false, true])
    for (const multi of [false, true]) {
      it(`arms and cancels ${after ? "after" : "at"} / ${multi ? "multiple" : "single"}`, async () => {
        render(<App />);
        expect(button("开始定时").disabled).toBe(true);
        if (after) await click("倒计时");
        else await click("明天");
        await click("选取位置");
        if (multi) {
          await click("多点");
          expect(button(after ? "开始倒计时" : "开始定时").disabled).toBe(true);
          await click("添加位置");
          await click("上移位置 2");
          await click("单点");
          await click("多点");
        }
        await click(after ? "开始倒计时" : "开始定时");
        expect(request.timings[0].kind).toBe(after ? "after" : "at");
        expect(request.pickIds).toEqual(multi ? ["2", "1"] : ["1"]);
        expect(request.intervalMs).toBe(multi ? 300 : 0);
        expect(Object.keys(request).sort()).toEqual([
          "counts",
          "intervalMs",
          "pickIds",
          "requestId",
          "timings",
        ]);
        expect(screen.getByText("距离点击还有")).toBeTruthy();
        act(() => close());
        await click("继续等待");
        await act(async () => {
          fireEvent.keyDown(window, { key: "Escape" });
        });
        expect(bridge.send).toHaveBeenCalledWith("cancel_task", {
          taskId: "ready",
        });
        expect(button(after ? "开始倒计时" : "开始定时").disabled).toBe(false);
      });
    }
  it("ignores stale events and stops after a partial sequence", async () => {
    render(<App />);
    await click("倒计时");
    await click("多点");
    await click("添加位置");
    await click("添加位置");
    await click("开始倒计时");
    const old = state;
    act(() => {
      push(tick({ phase: "skipped", sentCount: 1, code: "TargetChanged" }));
      push(old);
    });
    expect(screen.getByText("已发送 1 / 2")).toBeTruthy();
    await click("重新设置");
    expect(button("开始定时").disabled).toBe(true);
  });
  it("shows permissions only on demand, and does not auto-arm after authorization", async () => {
    render(<App />);
    bridge.send.mockRejectedValueOnce("AccessRequired");
    await click("选取位置");
    expect(button("打开系统设置")).toBeTruthy();
    await click("再次检查");
    expect(button("开始定时").disabled).toBe(true);
    expect(bridge.send.mock.calls.map((c) => c[0])).not.toContain("arm_task");
  });
});

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const setField = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const paste = (name: string, value: string) =>
  fireEvent.paste(field(name), { clipboardData: { getData: () => value } });
describe("count and independent scheduling", () => {
  it("keeps the count chosen before capture and sends an explicit interval", async () => {
    render(<App />);
    await click("倒计时");
    await click("增加次数");
    await click("选取位置");
    expect(field("点击次数").value).toBe("2");
    for (const v of ["", "0", "1000"]) {
      setField("点击次数", v);
      expect(button("开始倒计时").disabled).toBe(true);
    }
    setField("点击次数", "3");
    setField("点击间隔（毫秒）", "50");
    expect(button("开始倒计时").disabled).toBe(true);
    setField("点击间隔（毫秒）", "600");
    await click("开始倒计时");
    expect(request.counts).toEqual([3]);
    expect(request.intervalMs).toBe(600);
    expect(request.timings).toEqual([{ kind: "after", durationMs: 5000 }]);
    act(() =>
      push(tick({ phase: "armed", sentCount: 1, sentHere: 1, pointIndex: 0 })),
    );
    expect(screen.getByText("第 2 / 3 次")).toBeTruthy();
    expect(button("取消后续点击")).toBeTruthy();
    act(() => push(tick({ phase: "sent", sentCount: 3 })));
    expect(screen.getByText("已发送 3 次点击")).toBeTruthy();
    await click("重新设置");
    expect(field("点击次数").value).toBe("1");
  });
  it("handles keyboard advance followed by a colon, compact paste and quick presets", async () => {
    render(<App />);
    setField("时", "9");
    await waitFor(() => expect(document.activeElement).toBe(field("分")));
    fireEvent.keyDown(field("分"), { key: ":" });
    expect(document.activeElement).toBe(field("分"));
    paste("分", "０９３０１５");
    expect(["时", "分", "秒"].map((label) => field(label).value)).toEqual([
      "09",
      "30",
      "15",
    ]);
    paste("时", "7：08：6");
    expect(["时", "分", "秒"].map((label) => field(label).value)).toEqual([
      "07",
      "08",
      "06",
    ]);
    await click("倒计时");
    await click("1 分钟");
    expect(field("分").value).toBe("01");
    expect(field("秒").value).toBe("00");
    await click("30 秒");
    expect(field("秒").value).toBe("30");
  });
  it("rejects overlapping groups, keeps per-point values across modes, replacement and sorting", async () => {
    render(<App />);
    await click("多点");
    await click("倒计时");
    await click("分别定时");
    await click("添加位置");
    await click("添加位置");
    expect(field("位置 1 秒").value).toBe("05");
    expect(field("位置 2 秒").value).toBe("10");
    paste("位置 1 时", "00:00:10");
    expect(button("开始倒计时").disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("时间冲突");
    paste("位置 2 分", "000008");
    setField("位置 2 点击次数", "3");
    setField("点击间隔（毫秒）", "1000");
    expect(button("开始倒计时").disabled).toBe(true);
    setField("点击间隔（毫秒）", "400");
    expect(screen.getByText(/执行顺序 2 → 1/)).toBeTruthy();
    await click("重选位置 2");
    await click("依次点击");
    await click("上移位置 2");
    await click("分别定时");
    await click("指定时刻");
    await click("倒计时");
    expect(field("位置 1 点击次数").value).toBe("3");
    expect(field("位置 1 秒").value).toBe("08");
    await click("开始倒计时");
    expect(request.pickIds).toEqual(["100", "1"]);
    expect(request.counts).toEqual([3, 1]);
    expect(request.timings).toEqual([
      { kind: "after", durationMs: 8000 },
      { kind: "after", durationMs: 10000 },
    ]);
    await click("取消倒计时");
    expect(field("位置 1 点击次数").value).toBe("3");
    await click("删除位置 1");
    expect(field("位置 1 点击次数").value).toBe("1");
    expect(field("位置 1 秒").value).toBe("10");
    expect(button("开始倒计时").disabled).toBe(true);
  });
  it("sends separate calendar dates and no hidden gap when each point clicks once", async () => {
    render(<App />);
    await click("多点");
    await click("明天");
    await click("分别定时");
    await click("添加位置");
    await click("添加位置");
    paste("位置 1 时", "11:22:33");
    paste("位置 2 秒", "10:00:00");
    await click("位置 1 选择日期");
    await click("下个月");
    const future = screen
      .getAllByRole("button")
      .find((b) => b.getAttribute("aria-label")?.endsWith("-15"))!;
    const chosen = future.getAttribute("aria-label");
    fireEvent.click(future);
    await click("开始定时");
    expect(request.timings).toHaveLength(2);
    expect(request.timings[0]).toMatchObject({
      kind: "at",
      localTime: "11:22:33",
      localDate: chosen,
    });
    expect(request.timings[1]).toMatchObject({
      kind: "at",
      localTime: "10:00:00",
    });
    expect(request.intervalMs).toBe(0);
    expect(request.counts).toEqual([1, 1]);
  });
  it("restores independent countdowns after a refresh while running and cancellation", async () => {
    state = {
      ...state,
      phase: "armed",
      taskId: "reload",
      draft: [point(1), point(2)],
      targets: [point(1), point(2)],
      timings: [
        { kind: "after", durationMs: 15000 },
        { kind: "after", durationMs: 4000 },
      ],
      timing: { kind: "after", durationMs: 4000 },
      counts: [3, 1],
      totalCount: 4,
      pointIndex: 1,
      intervalMs: 400,
    };
    render(<App />);
    expect(screen.getByText("位置 2")).toBeTruthy();
    await click("取消倒计时");
    expect(field("位置 1 秒").value).toBe("15");
    expect(field("位置 2 秒").value).toBe("04");
    expect(field("位置 1 点击次数").value).toBe("3");
  });
});

const randomSwitch = () => screen.getByRole("switch", { name: "随机延迟" });
const toggleRandom = () => fireEvent.click(randomSwitch());
describe("random delays", () => {
  it("keeps independent fixed and range drafts, and rejects bad bounds", async () => {
    render(<App />);
    await click("倒计时");
    await click("选取位置");
    expect(screen.queryByRole("switch")).toBeNull();
    await click("增加次数");
    expect(randomSwitch().getAttribute("aria-checked")).toBe("false");
    setField("点击间隔（毫秒）", "450");
    toggleRandom();
    expect(field("最短间隔（毫秒）").value).toBe("450");
    expect(field("最长间隔（毫秒）").value).toBe("650");
    for (const [low, high] of [
      ["", "800"],
      ["99", "800"],
      ["600", "600"],
      ["601", "600"],
      ["600", ""],
      ["600", "60001"],
    ]) {
      setField("最短间隔（毫秒）", low);
      setField("最长间隔（毫秒）", high);
      expect(button("开始倒计时").disabled).toBe(true);
    }
    setField("最短间隔（毫秒）", "３００");
    setField("最长间隔（毫秒）", "１０００");
    toggleRandom();
    expect(field("点击间隔（毫秒）").value).toBe("450");
    toggleRandom();
    expect(field("最短间隔（毫秒）").value).toBe("300");
    expect(field("最长间隔（毫秒）").value).toBe("1000");
    await click("开始倒计时");
    expect(request.intervalMs).toBe(300);
    expect(request.maxIntervalMs).toBe(1000);
    expect(screen.getByText("300–1000 毫秒")).toBeTruthy();
    act(() =>
      push(tick({ sentCount: 1, sentHere: 1, sampledIntervalMs: 721 })),
    );
    expect(screen.getByText("本次 721 毫秒")).toBeTruthy();
    act(() => push(tick({ phase: "sent", sentCount: 2 })));
    await click("重新设置");
    await click("增加次数");
    expect(randomSwitch().getAttribute("aria-checked")).toBe("false");
    expect(field("点击间隔（毫秒）").value).toBe("300");
  });
  it("reserves the longest possible repeat interval and drops unused range values", async () => {
    render(<App />);
    await click("多点");
    await click("分别定时");
    await click("倒计时");
    await click("添加位置");
    await click("添加位置");
    expect(screen.queryByRole("switch")).toBeNull();
    setField("位置 1 点击次数", "3");
    paste("位置 2 时", "00:00:06");
    expect(button("开始倒计时").disabled).toBe(false);
    toggleRandom();
    expect(button("开始倒计时").disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("最长间隔");
    setField("最长间隔（毫秒）", "400");
    expect(button("开始倒计时").disabled).toBe(false);
    setField("位置 1 点击次数", "1");
    expect(screen.queryByRole("switch")).toBeNull();
    await click("开始倒计时");
    expect(request.intervalMs).toBe(0);
    expect(request).not.toHaveProperty("maxIntervalMs");
    await click("取消倒计时");
    setField("位置 1 点击次数", "2");
    expect(field("最长间隔（毫秒）").value).toBe("400");
    await click("开始倒计时");
    expect(request.maxIntervalMs).toBe(400);
    expect(request.timings).toEqual([
      { kind: "after", durationMs: 5000 },
      { kind: "after", durationMs: 6000 },
    ]);
  });
  it("restores a sequential random interval on refresh and cancels back to a fixed gap", async () => {
    state = {
      ...state,
      phase: "armed",
      taskId: "active",
      draft: [point(1), point(2)],
      targets: [point(1), point(2)],
      timing: { kind: "after", durationMs: 9000 },
      counts: [1, 1],
      totalCount: 2,
      intervalMs: 450,
      maxIntervalMs: 950,
    };
    render(<App />);
    await click("取消倒计时");
    expect(randomSwitch().getAttribute("aria-checked")).toBe("true");
    expect(field("最长间隔（毫秒）").value).toBe("950");
    await click("开始倒计时");
    expect(request.maxIntervalMs).toBe(950);
    await click("取消倒计时");
    toggleRandom();
    await click("开始倒计时");
    expect(request.intervalMs).toBe(450);
    expect(request).not.toHaveProperty("maxIntervalMs");
  });
  it("suggests non-overlapping independent times using the upper bound", async () => {
    render(<App />);
    await click("倒计时");
    await click("多点");
    await click("分别定时");
    await click("添加位置");
    setField("位置 1 点击次数", "4");
    toggleRandom();
    setField("最长间隔（毫秒）", "3000");
    await click("添加位置");
    expect(field("位置 2 秒").value).toBe("15");
    expect(button("开始倒计时").disabled).toBe(false);
  });
  it("shows the active shortcut and clears it after manual edits", async () => {
    render(<App />);
    await click("5 分钟后");
    expect(button("5 分钟后").getAttribute("aria-pressed")).toBe("true");
    paste("时", "11:30:07");
    expect(button("5 分钟后").getAttribute("aria-pressed")).toBe("false");
    await click("倒计时");
    expect(button("5 秒").getAttribute("aria-pressed")).toBe("true");
    await click("30 秒");
    expect(button("5 秒").getAttribute("aria-pressed")).toBe("false");
    expect(button("30 秒").getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(button("倒计时"), { key: "ArrowLeft" });
    expect(button("指定时刻").getAttribute("aria-pressed")).toBe("true");
  });
});

it("selects an entire numeric value on a primary press and allows context clicks", async () => {
  render(<App />);
  await click("增加次数");
  toggleRandom();
  for (const name of [
    "时",
    "点击次数",
    "最短间隔（毫秒）",
    "最长间隔（毫秒）",
  ]) {
    const input = field(name);
    input.setSelectionRange(1, 1);
    expect(fireEvent.mouseDown(input, { button: 0 })).toBe(false);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([
      0,
      input.value.length,
    ]);
    expect(fireEvent.mouseDown(input, { button: 2 })).toBe(true);
  }
});
