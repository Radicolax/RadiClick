// Run the same production worker loop with a channel in place of the WebView.
// This integration crate does not import the native input module or call OS input APIs.
extern crate self as tauri;
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[path = "../src/clock.rs"]
mod clock;
#[path = "../src/engine.rs"]
pub mod engine;
use clock::{Schedule, Stamp, Timing};
use engine::{Phase, Point, Snapshot, Task};
use platform::Pick;

type Code = &'static str;
type Result<T> = std::result::Result<T, Code>;
fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub struct AppHandle(mpsc::Sender<Snapshot>);
impl AppHandle {
    fn exit(&self, _: i32) {
        panic!("unexpected exit")
    }
}
pub trait Emitter {
    fn emit_to(&self, target: &str, event: &str, snap: &Snapshot) -> Result<()>;
}
impl Emitter for AppHandle {
    fn emit_to(&self, target: &str, event: &str, snap: &Snapshot) -> Result<()> {
        assert_eq!((target, event), ("main", "task-changed"));
        self.0.send(snap.clone()).map_err(|_| "Closed")
    }
}

mod platform {
    use super::*;
    pub static TRACE: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());
    #[derive(Clone, Debug)]
    pub struct Pick {
        pub point: Point,
        pub blocked: bool,
    }
    impl Pick {
        pub fn fixture(i: usize) -> Self {
            Self {
                point: Point {
                    pick_id: format!("p{i}"),
                    x: i as f64,
                    y: 1.,
                    app_label: "Test".into(),
                    display_label: "Test".into(),
                    unit: "test",
                },
                blocked: false,
            }
        }
        pub fn check(&self) -> Result<()> {
            if self.blocked {
                Err("TargetChanged")
            } else {
                Ok(())
            }
        }
    }
    pub fn access() -> bool {
        true
    }
    pub fn send(p: &Point) -> Result<()> {
        thread::sleep(Duration::from_millis(12));
        TRACE
            .lock()
            .unwrap()
            .push((p.pick_id.clone(), Instant::now()));
        Ok(())
    }
}

#[test]
fn live_worker_dispatch_cancel_and_stop_on_occlusion() {
    let (tx, rx) = mpsc::channel();
    let e = engine::Engine::install(AppHandle(tx));
    let launch = |blocked: bool, ms: u64| {
        let mut picks: Vec<_> = (1..=3).map(Pick::fixture).collect();
        picks[1].blocked = blocked;
        let now = Stamp::now();
        let start = now.mono;
        let schedule = Schedule::new(Timing::After { duration_ms: ms }, now).unwrap();
        let mut m = e.state.lock().unwrap();
        m.draft = picks.clone();
        let task = Task::new(picks, schedule, 100);
        let key = task.id.clone();
        m.task = Some(task);
        m.change(Phase::Armed, None);
        drop(m);
        e.wake();
        (key, start)
    };
    let wait = |phase| {
        let end = Instant::now() + Duration::from_secs(4);
        loop {
            rx.recv_timeout(end.saturating_duration_since(Instant::now()))
                .expect("worker event");
            if e.state.lock().unwrap().phase == phase {
                break;
            }
        }
    };
    let (cancelled, _) = launch(false, 1000);
    thread::sleep(Duration::from_millis(50));
    e.state.lock().unwrap().cancel(&cancelled).unwrap();
    e.wake();
    thread::sleep(Duration::from_millis(1030));
    assert!(platform::TRACE.lock().unwrap().is_empty());
    let (_, start) = launch(false, 1000);
    assert_eq!(e.state.lock().unwrap().cancel(&cancelled), Err("StaleTask"));
    wait(Phase::Sent);
    {
        let mut trace = platform::TRACE.lock().unwrap();
        assert_eq!(
            trace.iter().map(|t| t.0.as_str()).collect::<Vec<_>>(),
            ["p1", "p2", "p3"]
        );
        assert!(trace[0].1 - start >= Duration::from_secs(1));
        for pair in trace.windows(2) {
            assert!(pair[1].1 - pair[0].1 >= Duration::from_millis(112));
        }
        trace.clear();
    }
    launch(true, 1000);
    wait(Phase::Skipped);
    assert_eq!(e.state.lock().unwrap().code, Some("TargetChanged"));
    thread::sleep(Duration::from_millis(250));
    {
        let mut trace = platform::TRACE.lock().unwrap();
        assert_eq!(trace.len(), 1);
        assert_eq!(trace[0].0, "p1");
        trace.clear();
    }
    // Real threaded execution, with requests submitted out of timestamp order.
    for separate in [true, false] {
        let now = Stamp::now();
        let start = now.mono;
        let request = engine::Request {
            request_id: id(),
            pick_ids: vec!["p0".into(), "p1".into()],
            counts: vec![1, 2],
            interval_ms: 150,
            max_interval_ms: Some(250),
            timings: if separate {
                vec![
                    Timing::After { duration_ms: 2000 },
                    Timing::After { duration_ms: 1000 },
                ]
            } else {
                vec![Timing::After { duration_ms: 1000 }]
            },
        };
        let mut m = e.state.lock().unwrap();
        m.draft = (0..2).map(Pick::fixture).collect();
        m.task = Some(Task::from_plan(m.draft.clone(), request.plan(now).unwrap()));
        m.change(Phase::Armed, None);
        drop(m);
        e.wake();
        wait(Phase::Sent);
        let mut trace = platform::TRACE.lock().unwrap();
        let actual = trace.iter().map(|item| item.0.as_str()).collect::<Vec<_>>();
        assert_eq!(
            actual,
            if separate {
                ["p1", "p1", "p0"]
            } else {
                ["p0", "p1", "p1"]
            }
        );
        assert!(trace[0].1 - start >= Duration::from_secs(1));
        if separate {
            assert!(trace[2].1 - start >= Duration::from_secs(2));
        }
        for pair in trace.windows(2) {
            assert!(pair[1].1 - pair[0].1 >= Duration::from_millis(162));
        }
        trace.clear();
    }
}
