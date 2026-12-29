use crate::{
    clock::{Schedule, Stamp, Timing},
    platform::{self, Pick},
    *,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};

static GENERATION: AtomicU64 = AtomicU64::new(0);
static WAKE: OnceLock<mpsc::Sender<()>> = OnceLock::new();
pub fn generation() -> u64 {
    GENERATION.load(Ordering::SeqCst)
}
pub extern "C" fn notify(reason: i32) {
    if reason != 3 {
        let mut old = generation();
        loop {
            let next = ((old & !7).wrapping_add(8)) | reason as u64;
            match GENERATION.compare_exchange_weak(old, next, Ordering::SeqCst, Ordering::SeqCst) {
                Ok(_) => break,
                Err(value) => old = value,
            }
        }
    }
    if let Some(tx) = WAKE.get() {
        let _ = tx.send(());
    }
}
pub fn reason() -> Code {
    match generation() & 7 {
        1 => "LayoutChanged",
        4 => "SpaceChanged",
        _ => "SessionUnavailable",
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub pick_id: String,
    pub app_label: String,
    pub display_label: String,
    pub x: f64,
    pub y: f64,
    pub unit: Code,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub request_id: String,
    pub pick_ids: Vec<String>,
    pub interval_ms: u64,
    pub max_interval_ms: Option<u64>,
    pub counts: Vec<usize>,
    // One shared start, or one start per original pick.
    pub timings: Vec<Timing>,
}

impl Request {
    fn validate_shape(&self) -> Result<()> {
        let n = self.pick_ids.len();
        if n == 0 || self.counts.len() != n || self.counts.iter().any(|c| !(1..=999).contains(c)) {
            return Err("InvalidCount");
        }
        if self.timings.len() != 1 && self.timings.len() != n {
            return Err("InvalidTime");
        }
        let absolute = matches!(self.timings[0], Timing::At { .. });
        if self
            .timings
            .iter()
            .any(|v| matches!(v, Timing::At { .. }) != absolute)
        {
            return Err("InvalidTime");
        }
        let needs_gap = (n > 1 && self.timings.len() == 1) || self.counts.iter().any(|&c| c > 1);
        if (needs_gap && !(100..=60_000).contains(&self.interval_ms))
            || (!needs_gap && (self.interval_ms != 0 || self.max_interval_ms.is_some()))
        {
            return Err("InvalidInterval");
        }
        if self
            .max_interval_ms
            .is_some_and(|max| max <= self.interval_ms || max > 60_000)
        {
            return Err("InvalidIntervalRange");
        }
        Ok(())
    }
    pub fn plan(&self, start: Stamp) -> Result<Plan> {
        self.validate_shape()?;
        // All delays share the same monotonic epoch, including validation time.
        let starts = self
            .timings
            .iter()
            .map(|t| Schedule::new(t.clone(), start.clone()))
            .collect::<Result<Vec<_>>>()?;
        let gap = Gap {
            min: self.interval_ms,
            max: self.max_interval_ms,
        };
        let mut order: Vec<_> = (0..self.pick_ids.len()).collect();
        if starts.len() > 1 {
            order.sort_by_key(|&i| starts[i].target);
            for pair in order.windows(2) {
                let [a, b] = [pair[0], pair[1]];
                let span = gap.longest_span(self.counts[a] - 1);
                if starts[b].target - starts[a].target < span + 200 {
                    return Err("ScheduleConflict");
                }
            }
        }
        Ok(Plan {
            starts,
            order,
            counts: self.counts.clone(),
            gap,
        })
    }
}

#[derive(Debug)]
pub struct Plan {
    starts: Vec<Schedule>,
    order: Vec<usize>,
    counts: Vec<usize>,
    gap: Gap,
}
#[derive(Debug)]
struct Gap {
    min: u64,
    max: Option<u64>,
}
impl Gap {
    fn longest_span(&self, gaps: usize) -> i64 {
        gaps as i64 * self.max.unwrap_or(self.min) as i64
    }
    fn sample(&self) -> u64 {
        self.max
            .map_or(self.min, |max| fastrand::u64(self.min..=max))
    }
}
impl Plan {
    pub fn first(&self) -> &Schedule {
        &self.starts[self.order[0]]
    }
}

#[derive(Clone, Copy, Serialize, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    #[default]
    Editing,
    Picking,
    Preparing,
    Armed,
    Checking,
    Dispatching,
    Cancelled,
    Sent,
    Skipped,
    Failed,
    Uncertain,
}
use Phase::*;
impl Phase {
    pub fn active(self) -> bool {
        matches!(self, Armed | Checking | Dispatching)
    }
    pub fn editable(self) -> bool {
        matches!(self, Editing | Cancelled)
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    revision: u64,
    phase: Phase,
    system_zone: String,
    task_id: Option<String>,
    pick_session_id: Option<String>,
    targets: Vec<Point>,
    draft: Vec<Point>,
    target_utc_ms: Option<i64>,
    remaining_ms: Option<i64>,
    interval_ms: u64,
    max_interval_ms: Option<u64>,
    sampled_interval_ms: Option<u64>,
    sent_count: usize,
    code: Option<Code>,
    submitted_utc_ms: Option<i64>,
    timing: Option<Timing>,
    timings: Vec<Timing>,
    counts: Vec<usize>,
    total_count: usize,
    point_index: usize,
    sent_here: usize,
    next_utc_ms: Option<i64>,
}

#[derive(Default)]
pub struct Model {
    pub draft: Vec<Pick>,
    pub epoch: u64,
    pub phase: Phase,
    pub revision: u64,
    pub code: Option<Code>,
    pub session: Option<String>,
    requests: HashSet<uuid::Uuid>,
    pub task: Option<Task>,
    pub quitting: bool,
}
pub struct Task {
    pub id: String,
    pub picks: Vec<Pick>,
    pub schedule: Schedule,
    plan: Plan,
    sampled_gap: Option<u64>,
    group: usize,
    sent_here: usize,
    total: usize,
    pub sent: usize,
    pub submitted: Option<i64>,
    stop: Option<Code>,
}
impl Task {
    pub fn from_plan(picks: Vec<Pick>, plan: Plan) -> Self {
        debug_assert_eq!(picks.len(), plan.order.len());
        Self {
            id: id(),
            picks,
            schedule: plan.first().clone(),
            total: plan.counts.iter().sum(),
            plan,
            sampled_gap: None,
            group: 0,
            sent_here: 0,
            sent: 0,
            submitted: None,
            stop: None,
        }
    }
    #[cfg(test)]
    pub fn new(picks: Vec<Pick>, schedule: Schedule, interval: u64) -> Self {
        let n = picks.len();
        Self::from_plan(
            picks,
            Plan {
                starts: vec![schedule],
                order: (0..n).collect(),
                counts: vec![1; n],
                gap: Gap {
                    min: interval,
                    max: None,
                },
            },
        )
    }
    fn point_index(&self) -> usize {
        self.plan.order[self.group]
    }
    fn next_start(&self) -> Option<&Schedule> {
        self.plan
            .order
            .get(self.group + 1)
            .and_then(|&idx| (self.plan.starts.len() > 1).then(|| &self.plan.starts[idx]))
    }
    fn check(&self, n: &Stamp) -> Result<i64> {
        let left = self.schedule.check(n)?;
        if let Some(next) = self.next_start() {
            // A late check must never squeeze remaining repeats into the next slot.
            let remaining = self.plan.counts[self.point_index()] - self.sent_here - 1;
            let needed = self.plan.gap.longest_span(remaining) + 100;
            if next.remaining(n) - left.max(0) < needed {
                return Err("ScheduleConflict");
            }
        }
        Ok(left)
    }
    fn advance(&mut self, now: Instant) {
        if self.sent_here == self.plan.counts[self.point_index()] {
            if let Some(start) = self.next_start() {
                self.schedule = start.clone();
                self.sampled_gap = None;
                self.group += 1;
                self.sent_here = 0;
                return;
            }
            self.group += 1;
            self.sent_here = 0;
        }
        // Sample exactly once per actual gap, never during polling or revalidation.
        let delay = self.plan.gap.sample();
        self.sampled_gap = self.plan.gap.max.map(|_| delay);
        self.schedule.next(now, delay);
    }
}
impl Model {
    fn snapshot(&self, n: Stamp) -> Snapshot {
        let t = self.task.as_ref();
        Snapshot {
            revision: self.revision,
            phase: self.phase,
            system_zone: n.zone.clone(),
            task_id: t.map(|t| t.id.clone()),
            pick_session_id: self.session.clone(),
            targets: t.map(|t| points(&t.picks)).unwrap_or_default(),
            draft: points(&self.draft),
            target_utc_ms: t.map(|t| t.plan.first().target),
            remaining_ms: t.map(|t| t.schedule.remaining(&n).max(0)),
            interval_ms: t.map_or(0, |t| t.plan.gap.min),
            max_interval_ms: t.and_then(|t| t.plan.gap.max),
            sampled_interval_ms: t.and_then(|t| t.sampled_gap),
            sent_count: t.map_or(0, |t| t.sent),
            code: self.code,
            submitted_utc_ms: t.and_then(|t| t.submitted),
            timing: t.map(|t| t.plan.first().timing.clone()),
            timings: t
                .map(|t| t.plan.starts.iter().map(|s| s.timing.clone()).collect())
                .unwrap_or_default(),
            counts: t.map(|t| t.plan.counts.clone()).unwrap_or_default(),
            total_count: t.map_or(0, |t| t.total),
            point_index: t.map_or(0, Task::point_index),
            sent_here: t.map_or(0, |t| t.sent_here),
            next_utc_ms: t.map(|t| t.schedule.deadline_utc()),
        }
    }
    pub fn change(&mut self, p: Phase, code: Option<Code>) {
        self.phase = p;
        self.code = code;
        self.revision += 1;
    }
    pub fn editable(&mut self) -> Result<()> {
        if !self.phase.editable() || self.quitting {
            return Err("Busy");
        }
        self.task = None;
        Ok(())
    }
    pub fn prepare(&mut self, req: &Request) -> Result<Vec<Pick>> {
        let nonce = uuid::Uuid::parse_str(&req.request_id).map_err(|_| "DuplicateRequest")?;
        if !self.requests.insert(nonce) {
            return Err("DuplicateRequest");
        }
        self.editable()?;
        let picks = self.validate(req)?;
        self.change(Preparing, None);
        Ok(picks)
    }
    fn validate(&self, req: &Request) -> Result<Vec<Pick>> {
        if self.epoch != generation() {
            return Err(reason());
        }
        let n = req.pick_ids.len();
        if n == 0 || n > self.draft.len() || (n > 1 && n != self.draft.len()) {
            return Err("InvalidPick");
        }
        req.validate_shape()?;
        let picks = &self.draft[..n];
        for (i, p) in picks.iter().enumerate() {
            if req.pick_ids[i] != p.point.pick_id {
                return Err("InvalidPick");
            }
            if picks[..i].iter().any(|q| duplicate(&q.point, &p.point)) {
                return Err("Duplicate");
            }
        }
        Ok(picks.to_vec())
    }
    pub fn cancel(&mut self, task_id: &str) -> Result<()> {
        let t = self
            .task
            .as_mut()
            .filter(|t| t.id == task_id)
            .ok_or("StaleTask")?;
        match self.phase {
            Armed | Checking => {
                if t.sent > 0 {
                    self.change(Skipped, Some("CancelledRemaining"))
                } else {
                    self.change(Cancelled, None)
                }
            }
            Dispatching if t.sent + 1 < t.total => {
                t.stop = Some("CancelledRemaining");
                self.revision += 1;
            }
            Cancelled => {}
            _ => return Err("TooLate"),
        }
        Ok(())
    }
    fn current(&self, key: &(String, usize), phase: Phase) -> bool {
        self.phase == phase
            && self
                .task
                .as_ref()
                .is_some_and(|t| t.id == key.0 && t.sent == key.1)
    }
    // The only transition that grants the worker a one-shot dispatch permit.
    fn commit(&mut self, key: &(String, usize), check: Result<()>, n: &Stamp) -> bool {
        if !self.current(key, Checking) {
            return false;
        }
        let t = self.task.as_mut().unwrap();
        let verdict = if self.epoch != generation() {
            Err(reason())
        } else {
            check.and_then(|_| t.check(n))
        };
        match verdict {
            Err(code) => self.change(Skipped, Some(code)),
            Ok(remaining) if remaining > 0 => self.change(Armed, None),
            Ok(_) => {
                t.submitted = Some(n.wall);
                self.change(Dispatching, None);
                return true;
            }
        }
        false
    }
    fn complete(&mut self, key: &(String, usize), result: Result<()>, now: Instant) {
        if !self.current(key, Dispatching) {
            return;
        }
        let t = self.task.as_mut().unwrap();
        if let Err(code) = result {
            self.change(
                if code == "PartialInput" {
                    Uncertain
                } else {
                    Failed
                },
                Some(code),
            );
            return;
        }
        t.sent += 1;
        t.sent_here += 1;
        if t.sent == t.total {
            self.change(Sent, None)
        } else if let Some(code) = t.stop {
            self.change(Skipped, Some(code))
        } else if self.epoch != generation() {
            self.change(Skipped, Some(reason()))
        } else {
            t.advance(now);
            self.change(Armed, None)
        }
    }
}
fn points(picks: &[Pick]) -> Vec<Point> {
    picks.iter().map(|p| p.point.clone()).collect()
}
pub fn duplicate(a: &Point, b: &Point) -> bool {
    a.x.round() == b.x.round() && a.y.round() == b.y.round()
}

pub struct Engine {
    pub state: Mutex<Model>,
    app: AppHandle,
    tx: mpsc::Sender<()>,
}
impl Engine {
    pub fn install(app: AppHandle) -> Arc<Self> {
        let (tx, rx) = mpsc::channel();
        let _ = WAKE.set(tx.clone());
        let engine = Arc::new(Self {
            state: Mutex::new(Model::default()),
            app,
            tx,
        });
        let worker = engine.clone();
        std::thread::Builder::new()
            .name("radi-scheduler".into())
            .spawn(move || loop {
                let wait = worker.step();
                match wait {
                    Some(d) if d.is_zero() => continue,
                    Some(d) => {
                        if let Err(mpsc::RecvTimeoutError::Disconnected) = rx.recv_timeout(d) {
                            break;
                        }
                    }
                    None => {
                        if rx.recv().is_err() {
                            break;
                        }
                    }
                }
            })
            .expect("scheduler thread");
        engine
    }
    pub fn snapshot(&self) -> Snapshot {
        let n = Stamp::now();
        self.state.lock().unwrap().snapshot(n)
    }
    pub fn publish(&self) -> Snapshot {
        let snap = self.snapshot();
        let _ = self.app.emit_to("main", "task-changed", &snap);
        snap
    }
    pub fn wake(&self) {
        let _ = self.tx.send(());
    }
    fn step(&self) -> Option<Duration> {
        let n = Stamp::now();
        let (key, pick) = {
            let mut m = self.state.lock().unwrap();
            if m.epoch != generation() && !matches!(m.phase, Picking | Preparing) {
                m.epoch = generation();
                if !m.draft.is_empty() {
                    m.draft.clear();
                    if m.phase.active() {
                        m.change(Skipped, Some(reason()))
                    } else if m.phase.editable() {
                        m.change(Editing, Some(reason()))
                    }
                    drop(m);
                    self.publish();
                    return None;
                }
            }
            if m.phase != Armed {
                return None;
            }
            let t = m.task.as_ref().unwrap();
            let verdict = t.check(&n);
            let key = (t.id.clone(), t.sent);
            let pick = t.picks[t.point_index()].clone();
            drop(m);
            let access = platform::access();
            let mut m = self.state.lock().unwrap();
            if !m.current(&key, Armed) {
                return Some(Duration::ZERO);
            }
            let left = match if access {
                verdict
            } else {
                Err("AccessRequired")
            } {
                Err(e) => {
                    m.change(Skipped, Some(e));
                    drop(m);
                    self.publish();
                    return None;
                }
                Ok(ms) => ms,
            };
            if left > 0 {
                return Some(Duration::from_millis((left as u64).min(1000)));
            }
            m.change(Checking, None);
            (key, pick)
        };
        self.publish();
        let start = Instant::now();
        let check = pick.check();
        let n = Stamp::now();
        let check = if start.elapsed() > Duration::from_millis(200) {
            Err("TargetUnknown")
        } else {
            check
        };
        let permit = self.state.lock().unwrap().commit(&key, check, &n);
        if permit {
            let result = platform::send(&pick.point);
            let done = Instant::now();
            let mut m = self.state.lock().unwrap();
            m.complete(&key, result, done);
            if m.quitting {
                drop(m);
                self.app.exit(0);
                return None;
            }
        }
        self.publish();
        Some(Duration::ZERO)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn scene(count: usize) -> (Model, Stamp, (String, usize)) {
        let mut n = Stamp {
            mono: Instant::now(),
            wall: 2000,
            zone: "Asia/Shanghai".into(),
        };
        let timer = Schedule::new(Timing::After { duration_ms: 5000 }, n.clone()).unwrap();
        let picks: Vec<Pick> = (0..count).map(Pick::fixture).collect();
        let task = Task::new(picks.clone(), timer, 300);
        let key = (task.id.clone(), 0);
        n.mono += Duration::from_secs(5);
        n.wall += 5000;
        (
            Model {
                phase: Checking,
                draft: picks,
                task: Some(task),
                ..Default::default()
            },
            n,
            key,
        )
    }
    #[test]
    fn duplicate_requests_and_invalidation() {
        let (mut m, n, key) = scene(2);
        let mut r = Request {
            pick_ids: vec!["p0".into()],
            request_id: id(),
            interval_ms: 0,
            max_interval_ms: None,
            timings: vec![Timing::After { duration_ms: 1000 }],
            counts: vec![1],
        };
        assert_eq!(m.prepare(&r).unwrap_err(), "Busy");
        m.cancel(&key.0).unwrap();
        assert_eq!(m.prepare(&r).unwrap_err(), "DuplicateRequest");
        r.request_id = id();
        assert!(m.prepare(&r).is_ok());
        m.phase = Editing;
        r.request_id = r.request_id.to_uppercase();
        assert_eq!(m.prepare(&r).unwrap_err(), "DuplicateRequest");
        let (mut m, _, k) = scene(2);
        m.epoch = 8;
        assert!(!m.commit(&k, Ok(()), &n));
        assert_eq!(m.phase, Skipped);
    }
    #[test]
    fn frozen_order_and_interval() {
        let (m, _, _) = scene(3);
        let mut r = Request {
            pick_ids: vec!["p0".into(), "p1".into(), "p2".into()],
            request_id: id(),
            interval_ms: 99,
            max_interval_ms: None,
            timings: vec![Timing::After { duration_ms: 1000 }],
            counts: vec![1; 3],
        };
        assert_eq!(m.validate(&r).unwrap_err(), "InvalidInterval");
        r.interval_ms = 300;
        assert_eq!(m.validate(&r).unwrap().len(), 3);
        r.pick_ids.swap(0, 1);
        assert_eq!(m.validate(&r).unwrap_err(), "InvalidPick");
        r.pick_ids = vec!["p0".into()];
        r.counts = vec![1];
        r.interval_ms = 0;
        assert_eq!(m.validate(&r).unwrap().len(), 1);
        r.pick_ids = vec!["forged".into()];
        assert_eq!(m.validate(&r).unwrap_err(), "InvalidPick");
    }
    #[test]
    fn no_catchup_or_replay() {
        let (mut m, mut n, mut key) = scene(3);
        for i in 0..3 {
            key.1 = i;
            m.phase = Checking;
            assert!(m.commit(&key, Ok(()), &n));
            assert!(!m.commit(&key, Ok(()), &n));
            n.mono += Duration::from_millis(40);
            m.complete(&key, Ok(()), n.mono);
            m.complete(&key, Ok(()), n.mono);
            assert_eq!(m.task.as_ref().unwrap().sent, i + 1);
            if i != 2 {
                assert_eq!(m.phase, Armed);
                assert_eq!(m.task.as_ref().unwrap().schedule.remaining(&n), 300);
                n.mono += Duration::from_millis(299);
                m.phase = Checking;
                let upcoming = (key.0.clone(), i + 1);
                assert!(!m.commit(&upcoming, Ok(()), &n));
                assert_eq!(m.phase, Armed);
                n.mono += Duration::from_millis(1);
            }
        }
        assert_eq!(m.phase, Sent);
        assert_eq!(m.cancel(&key.0), Err("TooLate"));
    }
    #[test]
    fn cancelled_during_send_and_occlusion() {
        for when in 0..3 {
            let (mut m, mut n, mut k) = scene(3);
            assert!(m.commit(&k, Ok(()), &n));
            if when == 0 {
                m.cancel(&k.0).unwrap()
            }
            m.complete(&k, Ok(()), n.mono);
            if when == 1 {
                m.cancel(&k.0).unwrap()
            }
            if when == 2 {
                n.mono += Duration::from_millis(300);
                m.phase = Checking;
                k.1 = 1;
                assert!(!m.commit(&k, Err("TargetChanged"), &n));
            }
            assert_eq!(m.phase, Skipped);
            assert_eq!(
                m.code,
                Some(if when == 2 {
                    "TargetChanged"
                } else {
                    "CancelledRemaining"
                })
            );
            assert_eq!(m.task.unwrap().sent, 1);
        }
    }
    #[test]
    fn short_write_and_error_are_terminal() {
        for code in ["PartialInput", "InputRejected"] {
            let (mut m, n, k) = scene(2);
            assert!(m.commit(&k, Ok(()), &n));
            m.complete(&k, Err(code), n.mono);
            assert_eq!(
                m.phase,
                if code == "PartialInput" {
                    Uncertain
                } else {
                    Failed
                }
            );
            assert!(!m.commit(&k, Ok(()), &n));
            assert_eq!(m.task.unwrap().sent, 0)
        }
    }
    #[test]
    fn ten_thousand_cancel_interleavings() {
        let mut seed = 20261228u64;
        for _ in 0..10000 {
            let (mut m, n, k) = scene(1);
            let stale = ("old".into(), 0);
            let mut attempts = 0;
            let mut cancelled = false;
            for _ in 0..16 {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
                match seed >> 61 {
                    0 => assert_eq!(m.cancel("old"), Err("StaleTask")),
                    1 | 2 => {
                        if m.cancel(&k.0).is_ok() {
                            cancelled = true
                        }
                    }
                    3 => assert!(!m.commit(&stale, Ok(()), &n)),
                    4 => m.complete(&k, Ok(()), n.mono),
                    5 => m.complete(&stale, Ok(()), n.mono),
                    _ => {
                        if m.commit(&k, Ok(()), &n) {
                            attempts += 1
                        }
                    }
                }
                assert!(attempts <= 1);
                if cancelled {
                    assert_eq!(attempts, 0)
                }
                assert!(m.task.as_ref().unwrap().sent <= attempts)
            }
        }
    }
    fn counted(counts: &[usize], seconds: &[u64], gap: u64) -> Request {
        Request {
            request_id: id(),
            pick_ids: (0..counts.len()).map(|i| format!("p{i}")).collect(),
            counts: counts.to_vec(),
            interval_ms: gap,
            max_interval_ms: None,
            timings: seconds
                .iter()
                .map(|s| Timing::After {
                    duration_ms: s * 1000,
                })
                .collect(),
        }
    }

    #[test]
    fn malformed_counts_and_conflicting_times() {
        let now = Stamp::now();
        for bad in [0, 1000, usize::MAX] {
            assert_eq!(
                counted(&[bad], &[1], 300).plan(now.clone()).unwrap_err(),
                "InvalidCount"
            );
        }
        for (counts, times, gap, code) in [
            (&[2, 1][..], &[2, 2][..], 300, "ScheduleConflict"),
            (&[2, 1], &[1, 2], 1000, "ScheduleConflict"),
            (&[1, 1], &[1, 2, 3], 0, "InvalidTime"),
            (&[3], &[5], 0, "InvalidInterval"),
            (&[1, 1], &[1, 2], 300, "InvalidInterval"),
            (&[1], &[], 0, "InvalidTime"),
        ] {
            assert_eq!(
                counted(counts, times, gap).plan(now.clone()).unwrap_err(),
                code
            );
        }
        let mut bad = counted(&[1, 2], &[1, 3], 300);
        bad.timings[1] = Timing::At {
            local_date: "2027-03-04".into(),
            local_time: "12:00:00".into(),
            expected_zone: "UTC".into(),
        };
        assert_eq!(bad.plan(now.clone()).unwrap_err(), "InvalidTime");
        bad.counts.pop();
        assert_eq!(bad.plan(now).unwrap_err(), "InvalidCount");
    }
    #[test]
    fn independent_starts_follow_time_not_pick_order() {
        let (mut m, mut n, mut key) = scene(2);
        let plan = counted(&[1, 3], &[4, 1], 300).plan(n.clone()).unwrap();
        let task = Task::from_plan(m.draft.clone(), plan);
        key.0 = task.id.clone();
        m.task = Some(task);
        let origin = n.mono;
        for (idx, (ms, point, here)) in [(1000, 1, 0), (1310, 1, 1), (1620, 1, 2), (4000, 0, 0)]
            .into_iter()
            .enumerate()
        {
            key.1 = idx;
            n.mono = origin + Duration::from_millis(ms);
            let s = m.snapshot(n.clone());
            assert_eq!(
                (s.total_count, s.point_index, s.sent_here, s.remaining_ms),
                (4, point, here, Some(0))
            );
            m.phase = Checking;
            assert!(m.commit(&key, Ok(()), &n));
            m.complete(&key, Ok(()), n.mono + Duration::from_millis(10));
        }
        assert_eq!(m.phase, Sent);
    }
    #[test]
    fn absolute_dates_and_repeats_keep_wall_deadlines() {
        let n = Stamp {
            zone: "UTC".into(),
            wall: 1_798_761_600_000,
            mono: Instant::now(),
        };
        let mut req = counted(&[1, 2], &[1, 2], 150);
        req.timings = ["2028-01-01", "2027-12-31"]
            .map(|date| Timing::At {
                local_date: date.into(),
                local_time: "13:00:00".into(),
                expected_zone: "UTC".into(),
            })
            .to_vec();
        let plan = req.plan(n).unwrap();
        assert_eq!(plan.order, [1, 0]);
        assert_eq!(plan.starts[0].target - plan.first().target, 86_400_000);
    }
    #[test]
    fn late_repeat_stops_and_mid_repeat_cancellation_is_final() {
        let (mut m, mut n, mut k) = scene(2);
        let plan = counted(&[3, 1], &[1, 2], 300).plan(n.clone()).unwrap();
        m.task = Some(Task::from_plan(m.draft.clone(), plan));
        k.0 = m.task.as_ref().unwrap().id.clone();
        n.mono += Duration::from_millis(1500);
        assert!(!m.commit(&k, Ok(()), &n));
        assert_eq!(m.code, Some("ScheduleConflict"));
        let (mut m, mut n, mut k) = scene(1);
        let plan = counted(&[999], &[1], 100).plan(n.clone()).unwrap();
        m.task = Some(Task::from_plan(m.draft.clone(), plan));
        k.0 = m.task.as_ref().unwrap().id.clone();
        n.mono += Duration::from_secs(1);
        assert!(m.commit(&k, Ok(()), &n));
        m.cancel(&k.0).unwrap();
        m.complete(&k, Ok(()), n.mono);
        assert_eq!(m.code, Some("CancelledRemaining"));
        assert_eq!(m.snapshot(n).sent_count, 1);
    }
    #[test]
    fn interval_range_validation_and_worst_case_reservation() {
        let now = Stamp::now();
        let mut req = counted(&[3, 1], &[1, 2], 100);
        for max in [0, 99, 100, 60_001, u64::MAX] {
            req.max_interval_ms = Some(max);
            assert_eq!(req.plan(now.clone()).unwrap_err(), "InvalidIntervalRange");
        }
        req.max_interval_ms = Some(401);
        assert_eq!(req.plan(now.clone()).unwrap_err(), "ScheduleConflict");
        req.max_interval_ms = Some(400);
        let plan = req.plan(now.clone()).unwrap();
        assert_eq!(plan.gap.longest_span(2), 800);
        req.counts[0] = 1;
        req.interval_ms = 0;
        assert_eq!(req.plan(now.clone()).unwrap_err(), "InvalidInterval");
        req.counts[0] = 2;
        req.interval_ms = 59_999;
        req.max_interval_ms = Some(60_000);
        req.timings.pop();
        assert!(req.plan(now).is_ok());
    }
    #[test]
    fn random_gaps_are_drawn_once_after_each_send_and_never_shift_independent_starts() {
        let (mut m, mut n, mut key) = scene(2);
        let origin = n.mono;
        let mut req = counted(&[1, 9], &[7, 1], 300);
        req.max_interval_ms = Some(500);
        let t = Task::from_plan(m.draft.clone(), req.plan(n.clone()).unwrap());
        key.0 = t.id.clone();
        m.task = Some(t);
        let start = m.snapshot(n.clone());
        assert_eq!(
            (start.remaining_ms, start.sampled_interval_ms),
            (Some(1000), None)
        );
        assert_eq!(start.max_interval_ms, Some(500));
        n.mono += Duration::from_secs(1);
        let mut expected = fastrand::Rng::with_seed(123);
        fastrand::seed(123);
        for i in 0..9 {
            key.1 = i;
            m.phase = Checking;
            assert!(m.commit(&key, Ok(()), &n));
            n.mono += Duration::from_millis(9);
            m.complete(&key, Ok(()), n.mono);
            let s = m.snapshot(n.clone());
            if i < 8 {
                let sampled = expected.u64(300..=500);
                assert_eq!(s.sampled_interval_ms, Some(sampled));
                assert_eq!(s.remaining_ms, Some(sampled as i64));
                assert_eq!(m.snapshot(n.clone()).next_utc_ms, s.next_utc_ms);
                n.mono += Duration::from_millis(sampled);
            } else {
                assert_eq!(s.point_index, 0);
                assert_eq!(s.sampled_interval_ms, None);
                assert_eq!(s.next_utc_ms, Some(n.wall + 7000));
                assert_eq!(
                    n.mono + Duration::from_millis(s.remaining_ms.unwrap() as u64),
                    origin + Duration::from_secs(7)
                );
            }
        }
    }
    #[test]
    fn random_sequential_transition_and_late_cancellation() {
        let (mut m, mut n, mut k) = scene(2);
        let mut req = counted(&[1, 1], &[1], 100);
        req.max_interval_ms = Some(101);
        let task = Task::from_plan(m.draft.clone(), req.plan(n.clone()).unwrap());
        k.0 = task.id.clone();
        m.task = Some(task);
        n.mono += Duration::from_secs(1);
        assert!(m.commit(&k, Ok(()), &n));
        m.complete(&k, Ok(()), n.mono);
        let snap = m.snapshot(n.clone());
        assert_eq!(snap.point_index, 1);
        assert!(matches!(snap.remaining_ms, Some(100..=101)));
        m.cancel(&k.0).unwrap();
        assert_eq!(m.code, Some("CancelledRemaining"));
        assert_eq!(m.snapshot(n).sent_count, 1);
    }
    #[test]
    fn late_random_group_stops_before_it_can_overlap() {
        let (mut m, mut n, mut k) = scene(2);
        let mut req = counted(&[3, 1], &[1, 2], 100);
        req.max_interval_ms = Some(400);
        let task = Task::from_plan(m.draft.clone(), req.plan(n.clone()).unwrap());
        k.0 = task.id.clone();
        m.task = Some(task);
        n.mono += Duration::from_millis(1101);
        assert!(!m.commit(&k, Ok(()), &n));
        assert_eq!(m.code, Some("ScheduleConflict"));
    }
}
