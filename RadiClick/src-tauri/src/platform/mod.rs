use crate::{id, Point, Result};
use std::{
    ffi::{c_char, c_void, CStr},
    sync::{mpsc, Arc, OnceLock},
    time::Duration,
};
use tauri::WebviewWindow;

extern "C" {
    fn rc_watch(change: extern "C" fn(i32)) -> i32;
    fn rc_access() -> i32;
    fn rc_request();
    fn rc_ready() -> i32;
    fn rc_pick(x: *mut f64, y: *mut f64) -> i32;
    fn rc_identify(x: f64, y: f64, name: *mut c_char, display: *mut i32) -> *mut c_void;
    fn rc_cover(window: *mut c_void, x: f64, y: f64) -> i32;
    fn rc_same(identity: *mut c_void, x: f64, y: f64) -> i32;
    fn rc_release(identity: *mut c_void);
    #[cfg(windows)]
    fn rc_unwatch();
}
static MONITOR: OnceLock<bool> = OnceLock::new();
pub fn watch(callback: extern "C" fn(i32)) {
    MONITOR.get_or_init(|| unsafe { rc_watch(callback) == 1 });
}
pub fn unwatch() {
    #[cfg(windows)]
    unsafe {
        rc_unwatch()
    }
}
pub fn access() -> bool {
    unsafe { rc_access() == 1 }
}
pub fn request() {
    unsafe { rc_request() }
}
fn status(value: i32) -> Result<()> {
    match value {
        1 => Ok(()),
        0 => Err("PickCancelled"),
        -2 => Err("SessionUnavailable"),
        -3 => Err("UserBusy"),
        -4 => Err("AccessRequired"),
        -5 => Err("LayoutChanged"),
        _ => Err("CaptureUnavailable"),
    }
}
pub fn ready() -> Result<()> {
    if MONITOR.get() != Some(&true) {
        return Err("SessionUnavailable");
    }
    status(unsafe { rc_ready() })
}

// The platform owns this immutable reference until the final read-only check exits.
// No UI objects are messaged through the pointer. AX calls have a separate deadline.
#[derive(Debug)]
struct Identity(*mut c_void);
unsafe impl Send for Identity {}
unsafe impl Sync for Identity {}
impl Drop for Identity {
    fn drop(&mut self) {
        unsafe { rc_release(self.0) }
    }
}

#[derive(Clone, Debug)]
pub struct Pick {
    pub point: Point,
    token: Arc<Identity>,
}
impl Pick {
    pub fn covered(&self, w: &WebviewWindow) -> bool {
        #[cfg(windows)]
        let handle = w.hwnd().map(|h| h.0);
        #[cfg(target_os = "macos")]
        let handle = w.ns_window();
        handle
            .map(|h| unsafe { rc_cover(h, self.point.x, self.point.y) != 0 })
            .unwrap_or(true)
    }
    fn matches(&self) -> Result<()> {
        match unsafe { rc_same(self.token.0, self.point.x, self.point.y) } {
            1 => Ok(()),
            -5 => Err("LayoutChanged"),
            _ => Err("TargetChanged"),
        }
    }
    pub fn check(&self) -> Result<()> {
        ready()?;
        let pick = self.clone();
        bounded(move || pick.matches(), 200)?;
        ready()
    }
}

// Timeouts cannot gain dispatch authority. Only the scheduler can call send().
pub fn bounded<T: Send + 'static>(
    f: impl FnOnce() -> Result<T> + Send + 'static,
    ms: u64,
) -> Result<T> {
    let (tx, rx) = mpsc::sync_channel(1);
    std::thread::Builder::new()
        .name("target-check".into())
        .spawn(move || {
            let _ = tx.send(f());
        })
        .map_err(|_| "TargetUnknown")?;
    rx.recv_timeout(Duration::from_millis(ms))
        .map_err(|_| "TargetUnknown")?
}
pub fn on_main<T: Send + 'static>(
    w: &WebviewWindow,
    f: impl FnOnce(WebviewWindow) -> Result<T> + Send + 'static,
) -> Result<T> {
    let (tx, rx) = mpsc::sync_channel(1);
    let handle = w.clone();
    w.run_on_main_thread(move || {
        let _ = tx.send(f(handle));
    })
    .map_err(|_| "CaptureUnavailable")?;
    rx.recv().map_err(|_| "CaptureUnavailable")?
}
pub fn capture(w: &WebviewWindow) -> Result<Pick> {
    ready()?;
    let (x, y) = on_main(w, |w| {
        w.hide().map_err(|_| "CaptureUnavailable")?;
        let (mut x, mut y) = (0., 0.);
        status(unsafe { rc_pick(&mut x, &mut y) })?;
        Ok((x, y))
    })?;
    if !x.is_finite() || !y.is_finite() {
        return Err("CaptureUnavailable");
    }
    // Let the compositor remove the panels before the AX/window hit test.
    std::thread::sleep(Duration::from_millis(if cfg!(target_os = "macos") {
        220
    } else {
        65
    }));
    ready()?;
    bounded(
        move || {
            let mut buf = [0 as c_char; 512];
            let mut screen = 0;
            let ptr = unsafe { rc_identify(x, y, buf.as_mut_ptr(), &mut screen) };
            if ptr.is_null() {
                return Err("TargetUnknown");
            }
            let token = Arc::new(Identity(ptr));
            let name = unsafe { CStr::from_ptr(buf.as_ptr()) }
                .to_string_lossy()
                .into_owned();
            let point = Point {
                pick_id: id(),
                x,
                y,
                display_label: format!("显示器 {screen}"),
                app_label: name,
                unit: if cfg!(windows) {
                    "winPhysicalPx"
                } else {
                    "quartzGlobal"
                },
            };
            Ok(Pick { point, token })
        },
        900,
    )
}

#[cfg(target_os = "macos")]
pub fn send(p: &Point) -> Result<()> {
    use objc2_core_foundation::CGPoint;
    use objc2_core_graphics::{
        CGEvent, CGEventField, CGEventFlags, CGEventTapLocation, CGEventType as E, CGMouseButton,
    };
    let make = |kind| {
        let e = CGEvent::new_mouse_event(None, kind, CGPoint::new(p.x, p.y), CGMouseButton::Left)
            .ok_or("InputRejected")?;
        CGEvent::set_flags(Some(&e), CGEventFlags::empty());
        if kind != E::MouseMoved {
            CGEvent::set_integer_value_field(Some(&e), CGEventField::MouseEventClickState, 1)
        }
        Ok::<_, crate::Code>(e)
    };
    let events = [
        make(E::MouseMoved)?,
        make(E::LeftMouseDown)?,
        make(E::LeftMouseUp)?,
    ];
    for event in events {
        CGEvent::post(CGEventTapLocation::HIDEventTap, Some(&event))
    }
    Ok(())
}

#[cfg(any(test, windows))]
fn normalize(p: i32, origin: i32, span: i32) -> Result<i32> {
    let delta = p as i64 - origin as i64;
    if !(1..=65536).contains(&span) || !(0..span as i64).contains(&delta) {
        return Err("LayoutChanged");
    }
    Ok((((2 * delta + 1) * 32768) / span as i64) as i32)
}
#[cfg(windows)]
pub fn send(p: &Point) -> Result<()> {
    use windows_sys::Win32::UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*};
    let metric = |index| unsafe { GetSystemMetrics(index) };
    let x = normalize(
        p.x as i32,
        metric(SM_XVIRTUALSCREEN),
        metric(SM_CXVIRTUALSCREEN),
    )?;
    let y = normalize(
        p.y as i32,
        metric(SM_YVIRTUALSCREEN),
        metric(SM_CYVIRTUALSCREEN),
    )?;
    let mouse = |flags, dx, dy| INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx,
                dy,
                dwFlags: flags,
                ..Default::default()
            },
        },
    };
    let batch = [
        mouse(
            MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            x,
            y,
        ),
        mouse(MOUSEEVENTF_LEFTDOWN, 0, 0),
        mouse(MOUSEEVENTF_LEFTUP, 0, 0),
    ];
    let size = std::mem::size_of::<INPUT>() as i32;
    let written = unsafe { SendInput(3, batch.as_ptr(), size) };
    if written == 2 {
        unsafe { SendInput(1, &batch[2], size) };
    }
    match written {
        3 => Ok(()),
        0 => Err("InputRejected"),
        _ => Err("PartialInput"),
    }
}

#[cfg(test)]
impl Pick {
    pub fn fixture(i: usize) -> Self {
        Self {
            point: Point {
                pick_id: format!("p{i}"),
                app_label: "Fixture".into(),
                display_label: "Test".into(),
                x: i as f64,
                y: 100.,
                unit: "test",
            },
            token: Arc::new(Identity(std::ptr::null_mut())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_virtual_origin() {
        assert_eq!(normalize(-640, -1280, 3200), Ok(13117));
        for size in [1280, 1920, 3200, 5120, 65536] {
            for px in 0..size {
                let x = normalize(px - 1280, -1280, size).unwrap();
                assert_eq!((x as i64 * size as i64 / 65536) as i32, px)
            }
        }
        assert!(normalize(-1281, -1280, 3200).is_err());
        assert!(normalize(0, 0, 65537).is_err());
    }
    #[test]
    fn read_only_timeout() {
        assert_eq!(
            bounded(
                || {
                    std::thread::sleep(Duration::from_millis(20));
                    Ok(())
                },
                1
            ),
            Err("TargetUnknown")
        );
    }
}
