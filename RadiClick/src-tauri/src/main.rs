#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod clock;
mod engine;
mod platform;

use clock::Stamp;
use engine::{duplicate, generation, reason, Engine, Phase, Point, Request, Snapshot, Task};
use std::{sync::Arc, time::Duration};
use tauri::{Emitter, Manager, State, WebviewWindow};
use Phase::*;
type Code = &'static str;
type Result<T> = std::result::Result<T, Code>;
type Service<'a> = State<'a, Arc<Engine>>;

fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn allowed(url: &tauri::Url) -> bool {
    let origin = (url.scheme(), url.host_str(), url.port());
    matches!(
        origin,
        ("tauri", Some("localhost"), None) | ("http", Some("tauri.localhost"), None)
    ) || (cfg!(debug_assertions) && origin == ("http", Some("127.0.0.1"), Some(1420)))
}
fn guard(w: &WebviewWindow) -> Result<()> {
    if w.label() == "main" && w.url().is_ok_and(|u| allowed(&u)) {
        Ok(())
    } else {
        Err("Forbidden")
    }
}
fn show(w: &WebviewWindow) {
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
}

#[tauri::command]
fn get_snapshot(window: WebviewWindow, engine: Service) -> Result<Snapshot> {
    guard(&window)?;
    Ok(engine.snapshot())
}
#[tauri::command]
fn check_access(window: WebviewWindow) -> Result<bool> {
    guard(&window)?;
    Ok(platform::access())
}
#[tauri::command]
fn request_access(window: WebviewWindow) -> Result<()> {
    guard(&window)?;
    window
        .run_on_main_thread(platform::request)
        .map_err(|_| "AccessRequired")
}
#[tauri::command]
async fn begin_pick(
    window: WebviewWindow,
    engine: Service<'_>,
    replace: Option<String>,
) -> Result<Snapshot> {
    guard(&window)?;
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (epoch, index) = {
            let mut m = engine.state.lock().unwrap();
            m.editable()?;
            if !m.draft.is_empty() && m.epoch != generation() {
                return Err(reason());
            }
            let index = match replace {
                Some(id) => m
                    .draft
                    .iter()
                    .position(|p| p.point.pick_id == id)
                    .ok_or("InvalidPick")?,
                None => m.draft.len(),
            };
            m.epoch = generation();
            m.session = Some(id());
            m.change(Picking, None);
            (m.epoch, index)
        };
        engine.publish();
        let result = platform::capture(&window);
        {
            let mut m = engine.state.lock().unwrap();
            m.session = None;
            let code = if generation() != epoch {
                m.draft.clear();
                Some(reason())
            } else {
                match result {
                    Ok(p)
                        if m.draft
                            .iter()
                            .enumerate()
                            .any(|(i, q)| i != index && duplicate(&p.point, &q.point)) =>
                    {
                        Some("Duplicate")
                    }
                    Ok(p) => {
                        if index == m.draft.len() {
                            m.draft.push(p)
                        } else {
                            m.draft[index] = p
                        }
                        None
                    }
                    Err("PickCancelled") => None,
                    Err(e) => Some(e),
                }
            };
            m.change(Editing, code);
        }
        show(&window);
        Ok(engine.publish())
    })
    .await
    .map_err(|_| "CaptureUnavailable")?
}

#[tauri::command]
fn edit_picks(window: WebviewWindow, engine: Service, pick_ids: Vec<String>) -> Result<Snapshot> {
    guard(&window)?;
    let mut m = engine.state.lock().unwrap();
    m.editable()?;
    let mut next = vec![];
    for (i, key) in pick_ids.iter().enumerate() {
        if pick_ids[..i].contains(key) {
            return Err("Duplicate");
        }
        let p = m
            .draft
            .iter()
            .find(|p| &p.point.pick_id == key)
            .ok_or("InvalidPick")?;
        next.push(p.clone());
    }
    m.draft = next;
    m.change(Editing, None);
    drop(m);
    Ok(engine.publish())
}
#[tauri::command]
fn reset_draft(window: WebviewWindow, engine: Service) -> Result<Snapshot> {
    guard(&window)?;
    let mut m = engine.state.lock().unwrap();
    if m.phase.active() || matches!(m.phase, Picking | Preparing) {
        return Err("Busy");
    }
    m.task = None;
    m.draft.clear();
    m.change(Editing, None);
    drop(m);
    Ok(engine.publish())
}

#[tauri::command]
async fn arm_task(
    window: WebviewWindow,
    engine: Service<'_>,
    request: Request,
) -> Result<Snapshot> {
    guard(&window)?;
    let engine = engine.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let start = Stamp::now();
        let plan = request.plan(start)?;
        let picks = {
            let mut m = engine.state.lock().unwrap();
            m.prepare(&request)?
        };
        engine.publish();
        let mut minimized = false;
        let result = (|| {
            let test = picks.clone();
            minimized = platform::on_main(&window, move |w| {
                let overlaps = test.iter().any(|p| p.covered(&w));
                if overlaps {
                    w.minimize().map_err(|_| "TargetChanged")?
                }
                Ok(overlaps)
            })?;
            if minimized {
                for _ in 0..20 {
                    std::thread::sleep(Duration::from_millis(35));
                    if window.is_minimized().unwrap_or(false) {
                        break;
                    }
                }
            }
            for p in &picks {
                p.check()?;
            }
            let now = Stamp::now();
            let schedule = plan.first();
            if schedule.check(&now)? <= 0 {
                return Err(if matches!(schedule.timing, clock::Timing::At { .. }) {
                    "PastTime"
                } else {
                    "Missed"
                });
            }
            let mut m = engine.state.lock().unwrap();
            if m.epoch != generation() {
                return Err(reason());
            }
            if m.phase != Preparing || m.quitting {
                return Err("Busy");
            }
            m.task = Some(Task::from_plan(picks, plan));
            m.change(Armed, None);
            Ok(())
        })();
        if let Err(code) = result {
            let mut m = engine.state.lock().unwrap();
            if m.epoch != generation() {
                m.draft.clear()
            }
            m.change(Editing, Some(code));
            drop(m);
            if minimized {
                show(&window)
            }
        }
        engine.wake();
        Ok(engine.publish())
    })
    .await
    .map_err(|_| "CaptureUnavailable")?
}
#[tauri::command]
fn cancel_task(window: WebviewWindow, engine: Service, task_id: String) -> Result<Snapshot> {
    guard(&window)?;
    engine.state.lock().unwrap().cancel(&task_id)?;
    engine.wake();
    Ok(engine.publish())
}
#[tauri::command]
fn quit_task(window: WebviewWindow, engine: Service, task_id: String) -> Result<()> {
    guard(&window)?;
    let mut m = engine.state.lock().unwrap();
    if !m.phase.active() || m.task.as_ref().is_none_or(|t| t.id != task_id) {
        return Err("StaleTask");
    }
    m.quitting = true;
    let _ = m.cancel(&task_id);
    let sending = m.phase == Dispatching;
    drop(m);
    if !sending {
        window.app_handle().exit(0)
    }
    Ok(())
}
fn intercept(app: &tauri::AppHandle) -> bool {
    let engine = app.state::<Arc<Engine>>();
    let m = engine.state.lock().unwrap();
    let (active, picking) = (
        m.phase.active() && !m.quitting,
        matches!(m.phase, Picking | Preparing),
    );
    drop(m);
    if active {
        if let Some(w) = app.get_webview_window("main") {
            show(&w);
            let _ = w.emit("confirm-close", ());
        }
    }
    active || picking
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if app
                .try_state::<Arc<Engine>>()
                .is_some_and(|engine| engine.state.lock().unwrap().phase != Picking)
            {
                if let Some(w) = app.get_webview_window("main") {
                    show(&w);
                }
            }
        }))
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("internal-only")
                .on_navigation(|_, url| allowed(url))
                .build(),
        )
        .setup(|app| {
            app.manage(Engine::install(app.handle().clone()));
            platform::watch(engine::notify);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            check_access,
            request_access,
            begin_pick,
            edit_picks,
            arm_task,
            cancel_task,
            reset_draft,
            quit_task
        ])
        .on_window_event(|w, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if intercept(w.app_handle()) {
                    api.prevent_close()
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("RadiClick")
        .run(|app, event| match event {
            tauri::RunEvent::ExitRequested { api, .. } if intercept(app) => api.prevent_exit(),
            tauri::RunEvent::Exit => platform::unwatch(),
            _ => (),
        });
}
