#define WIN32_LEAN_AND_MEAN
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <windowsx.h>
#include <wtsapi32.h>
#include <shellscalingapi.h>
#include <dwmapi.h>
#include <math.h>
#include <stdint.h>
#include "desktop.h"

#define LIMIT 64
typedef struct {
    RECT rect;
    WCHAR device[32];
    DWORD rotation;
    UINT dx, dy;
    DWORD primary;
} Screen;
typedef struct {
    int n;
    Screen screens[LIMIT];
} Layout;
typedef struct {
    HWND root;
    DWORD pid;
    FILETIME birth;
    RECT rect;
    Layout layout;
} Identity;
static Change changed;
static volatile LONG epoch, blocked;
static HWND watcher;
static HWINEVENTHOOK desktopWatch;
static void CALLBACK desktopChanged(HWINEVENTHOOK hook, DWORD event, HWND w, LONG obj, LONG child,
                                    DWORD thread, DWORD time) {
    (void)hook;
    (void)event;
    (void)w;
    (void)obj;
    (void)child;
    (void)thread;
    (void)time;
    InterlockedIncrement(&epoch);
    changed(SESSION);
}

static BOOL CALLBACK collect(HMONITOR h, HDC dc, LPRECT rect, LPARAM data) {
    (void)dc;
    (void)rect;
    Layout *l = (Layout *)data;
    MONITORINFOEXW m = {0};
    m.cbSize = sizeof(m);
    DEVMODEW mode = {0};
    mode.dmSize = sizeof(mode);
    if (l->n >= LIMIT || !GetMonitorInfoW(h, (MONITORINFO *)&m) ||
        !EnumDisplaySettingsW(m.szDevice, ENUM_CURRENT_SETTINGS, &mode))
        return FALSE;
    Screen *s = &l->screens[l->n++];
    s->rect = m.rcMonitor;
    s->primary = m.dwFlags;
    s->rotation = mode.dmDisplayOrientation;
    lstrcpynW(s->device, m.szDevice, 32);
    return SUCCEEDED(GetDpiForMonitor(h, MDT_EFFECTIVE_DPI, &s->dx, &s->dy));
}
static int at(Layout *l, POINT p) {
    for (int i = 0; i < l->n; i++)
        if (PtInRect(&l->screens[i].rect, p))
            return i + 1;
    return 0;
}
static BOOL monitors(Layout *l) {
    ZeroMemory(l, sizeof(*l));
    return EnumDisplayMonitors(NULL, NULL, collect, (LPARAM)l) && l->n > 0;
}
static BOOL dpi(void) {
    return AreDpiAwarenessContextsEqual(GetThreadDpiAwarenessContext(),
                                        DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
}
static LRESULT CALLBACK notifyProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_WTSSESSION_CHANGE:
        if (wp == WTS_SESSION_UNLOCK || wp == WTS_CONSOLE_CONNECT)
            InterlockedExchange(&blocked, 0);
        else if (wp == WTS_SESSION_LOCK || wp == WTS_CONSOLE_DISCONNECT || wp == WTS_SESSION_LOGOFF)
            InterlockedExchange(&blocked, 1);
        InterlockedIncrement(&epoch);
        changed(SESSION);
        break;
    case WM_POWERBROADCAST:
        if (wp == PBT_APMSUSPEND || wp == PBT_APMRESUMEAUTOMATIC || wp == PBT_APMRESUMESUSPEND) {
            InterlockedIncrement(&epoch);
            changed(SESSION);
        }
        return TRUE;
    case WM_DISPLAYCHANGE:
    case WM_DPICHANGED:
        InterlockedIncrement(&epoch);
        changed(DISPLAY);
        break;
    case WM_TIMECHANGE:
        changed(CLOCK);
        break;
    case WM_DESTROY:
        WTSUnRegisterSessionNotification(hwnd);
        break;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}
int rc_watch(Change notify) {
    changed = notify;
    WNDCLASSW c = {0};
    c.lpfnWndProc = notifyProc;
    c.hInstance = GetModuleHandleW(NULL);
    c.lpszClassName = L"RadiClick.Session";
    if (!dpi() || !RegisterClassW(&c))
        return 0;
    watcher = CreateWindowW(c.lpszClassName, L"", WS_POPUP, 0, 0, 0, 0, NULL, NULL, c.hInstance, NULL);
    desktopWatch = SetWinEventHook(EVENT_SYSTEM_DESKTOPSWITCH, EVENT_SYSTEM_DESKTOPSWITCH, NULL,
                                   desktopChanged, 0, 0, WINEVENT_OUTOFCONTEXT);
    return desktopWatch && watcher && WTSRegisterSessionNotification(watcher, NOTIFY_FOR_THIS_SESSION);
}
void rc_unwatch(void) {
    if (desktopWatch)
        UnhookWinEvent(desktopWatch);
    if (watcher)
        DestroyWindow(watcher);
}
int rc_access(void) { return 1; }
void rc_request(void) {}
static BOOL buttonDown(void) {
    return (GetAsyncKeyState(VK_LBUTTON) | GetAsyncKeyState(VK_RBUTTON) | GetAsyncKeyState(VK_MBUTTON) |
            GetAsyncKeyState(VK_XBUTTON1) | GetAsyncKeyState(VK_XBUTTON2)) &
           0x8000;
}
int rc_ready(void) {
    if (!dpi() || blocked || GetSystemMetrics(SM_REMOTESESSION))
        return INACTIVE;
    HDESK desk = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
    WCHAR name[256] = {0};
    DWORD n = 0;
    if (!desk)
        return INACTIVE;
    BOOL active = GetUserObjectInformationW(desk, UOI_NAME, name, sizeof(name), &n) &&
                  lstrcmpiW(name, L"Default") == 0;
    CloseDesktop(desk);
    if (!active)
        return INACTIVE;
    if (buttonDown() ||
        ((GetAsyncKeyState(VK_MENU) | GetAsyncKeyState(VK_CONTROL) | GetAsyncKeyState(VK_SHIFT) |
          GetAsyncKeyState(VK_LWIN) | GetAsyncKeyState(VK_RWIN)) &
         0x8000))
        return BUSY;
    return OK;
}
static DWORD integrity(HANDLE process) {
    HANDLE token = NULL;
    DWORD size = 0, level = 0;
    if (!OpenProcessToken(process, TOKEN_QUERY, &token))
        return 0;
    GetTokenInformation(token, TokenIntegrityLevel, NULL, 0, &size);
    TOKEN_MANDATORY_LABEL *label = LocalAlloc(LPTR, size);
    if (label && GetTokenInformation(token, TokenIntegrityLevel, label, size, &size)) {
        PSID sid = label->Label.Sid;
        level = *GetSidSubAuthority(sid, *GetSidSubAuthorityCount(sid) - 1);
    }
    LocalFree(label);
    CloseHandle(token);
    return level;
}
static BOOL identify(POINT pt, Identity *out, char *label, int *display) {
    if (!monitors(&out->layout) || !(*display = at(&out->layout, pt)))
        return FALSE;
    HWND w = GetAncestor(WindowFromPoint(pt), GA_ROOT);
    if (!w || w == GetDesktopWindow() || w == GetShellWindow() || !IsWindowVisible(w) ||
        !IsWindowEnabled(w) || IsIconic(w) || !GetWindowRect(w, &out->rect) || !PtInRect(&out->rect, pt))
        return FALSE;
    DWORD cloaked = 0;
    if (FAILED(DwmGetWindowAttribute(w, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) || cloaked)
        return FALSE;
    out->root = w;
    if (!GetWindowThreadProcessId(w, &out->pid) || out->pid == GetCurrentProcessId())
        return FALSE;
    HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, out->pid);
    if (!proc)
        return FALSE;
    FILETIME exit, kernel, user;
    WCHAR file[1024];
    DWORD len = 1024;
    DWORD level = integrity(proc);
    BOOL ok = level && level <= integrity(GetCurrentProcess()) && level < SECURITY_MANDATORY_HIGH_RID &&
              GetProcessTimes(proc, &out->birth, &exit, &kernel, &user) &&
              QueryFullProcessImageNameW(proc, 0, file, &len);
    CloseHandle(proc);
    if (!ok)
        return FALSE;
    WCHAR *base = wcsrchr(file, L'\\');
    base = base ? base + 1 : file;
    if (!lstrcmpiW(base, L"LockApp.exe") || !lstrcmpiW(base, L"LogonUI.exe") ||
        !lstrcmpiW(base, L"consent.exe"))
        return FALSE;
    WCHAR *ext = wcsrchr(base, L'.');
    if (ext)
        *ext = 0;
    return !label || WideCharToMultiByte(CP_UTF8, 0, base, -1, label, 512, NULL, NULL) > 0;
}
void *rc_identify(double x, double y, char label[512], int *display) {
    POINT pt = {(LONG)x, (LONG)y};
    Identity *r = LocalAlloc(LPTR, sizeof(Identity));
    if (r && identify(pt, r, label, display))
        return r;
    LocalFree(r);
    return NULL;
}
void rc_release(void *handle) { LocalFree(handle); }
int rc_same(void *handle, double x, double y) {
    Identity *old = handle, cur = {0};
    int display;
    POINT pt = {(LONG)x, (LONG)y};
    if (!identify(pt, &cur, NULL, &display))
        return 0;
    if (memcmp(&old->layout, &cur.layout, sizeof(Layout)))
        return LAYOUT;
    return cur.root == old->root && cur.pid == old->pid && EqualRect(&cur.rect, &old->rect) &&
           !CompareFileTime(&cur.birth, &old->birth);
}
int rc_cover(void *window, double x, double y) {
    RECT rect;
    POINT pt = {(LONG)x, (LONG)y};
    HWND w = window;
    return IsWindowVisible(w) && !IsIconic(w) && GetWindowRect(w, &rect) && PtInRect(&rect, pt);
}

typedef struct {
    Layout layout;
    HWND panels[LIMIT], tip;
    POINT p, start;
    BOOL ready, tracking, dragged, cancelling;
    ULONGLONG until;
    int status;
} Picker;
static Picker *pick;
#define WAITING 2
static BOOL own(HWND w) {
    if (!pick || !w)
        return FALSE;
    for (int i = 0; i < pick->layout.n; i++)
        if (w == pick->panels[i])
            return TRUE;
    return FALSE;
}
static void drawTip(HWND w) {
    PAINTSTRUCT ps;
    HDC dc = BeginPaint(w, &ps);
    RECT r;
    GetClientRect(w, &r);
    FillRect(dc, &r, (HBRUSH)GetStockObject(BLACK_BRUSH));
    SetTextColor(dc, RGB(255, 255, 255));
    SetBkMode(dc, TRANSPARENT);
    HFONT font = CreateFontW(-MulDiv(14, GetDpiForWindow(w), 96), 0, 0, 0, FW_MEDIUM, FALSE, FALSE,
                             FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Microsoft YaHei UI");
    HGDIOBJ old = SelectObject(dc, font);
    WCHAR t[128];
    wsprintfW(t, L"单击选取   方向键微调   回车确认   Esc 取消      X %ld   Y %ld", pick->p.x,
              pick->p.y);
    DrawTextW(dc, t, -1, &r, DT_SINGLELINE | DT_CENTER | DT_VCENTER);
    SelectObject(dc, old);
    DeleteObject(font);
    EndPaint(w, &ps);
}
static void redraw(void) {
    int index = at(&pick->layout, pick->p) - 1;
    if (index < 0)
        return;
    Screen s = pick->layout.screens[index];
    RECT r = s.rect;
    int w = MulDiv(480, s.dx, 96), h = MulDiv(42, s.dy, 96), gap = h / 2;
    int top = pick->p.y < r.top + h * 3 ? r.bottom - h - gap : r.top + gap;
    SetWindowPos(pick->tip, HWND_TOPMOST, (r.left + r.right - w) / 2, top, w, h,
                 SWP_SHOWWINDOW | SWP_NOACTIVATE);
    SetWindowRgn(pick->tip, CreateRoundRectRgn(0, 0, w, h, h / 2, h / 2), TRUE);
    InvalidateRect(pick->tip, NULL, FALSE);
    for (int i = 0; i < pick->layout.n; i++)
        InvalidateRect(pick->panels[i], NULL, FALSE);
}
static void drawPanel(HWND w) {
    PAINTSTRUCT ps;
    HDC dc = BeginPaint(w, &ps);
    RECT r;
    GetClientRect(w, &r);
    POINT p = pick->p;
    ScreenToClient(w, &p);
    FillRect(dc, &r, (HBRUSH)GetStockObject(BLACK_BRUSH));
    if (PtInRect(&r, p)) {
        HGDIOBJ old = SelectObject(dc, GetStockObject(WHITE_PEN));
        MoveToEx(dc, p.x, 0, NULL);
        LineTo(dc, p.x, r.bottom);
        MoveToEx(dc, 0, p.y, NULL);
        LineTo(dc, r.right, p.y);
        HGDIOBJ brush = SelectObject(dc, GetStockObject(HOLLOW_BRUSH));
        int d = MulDiv(12, GetDpiForWindow(w), 96);
        Ellipse(dc, p.x - d, p.y - d, p.x + d, p.y + d);
        SelectObject(dc, brush);
        SelectObject(dc, old);
    }
    EndPaint(w, &ps);
}
static LRESULT CALLBACK pickProc(HWND w, UINT msg, WPARAM wp, LPARAM lp) {
    // Closing the active panel dispatches WM_ACTIVATEAPP synchronously.
    // Once an input has committed, teardown must not convert OK to CANCEL.
    if (!pick || pick->status != WAITING)
        return DefWindowProcW(w, msg, wp, lp);
    switch (msg) {
    case WM_PAINT:
        if (w == pick->tip)
            drawTip(w);
        else
            drawPanel(w);
        return 0;
    case WM_ERASEBKGND:
        return 1;
    case WM_ACTIVATEAPP:
        if (!wp)
            pick->status = CANCEL;
        return 0;
    case WM_CLOSE:
    case WM_CANCELMODE:
        pick->status = CANCEL;
        return 0;
    case WM_DISPLAYCHANGE:
        pick->status = LAYOUT;
        return 0;
    case WM_KEYDOWN: {
        POINT p = pick->p;
        if (wp == VK_ESCAPE) {
            if (pick->tracking)
                pick->cancelling = TRUE;
            else
                pick->status = CANCEL;
        } else if (wp == VK_RETURN && pick->ready && !buttonDown() && !pick->tracking)
            pick->status = OK;
        else if (wp == VK_LEFT)
            p.x--;
        else if (wp == VK_RIGHT)
            p.x++;
        else if (wp == VK_UP)
            p.y--;
        else if (wp == VK_DOWN)
            p.y++;
        if (at(&pick->layout, p)) {
            pick->p = p;
            redraw();
        }
        pick->until = GetTickCount64() + 30000;
        return 0;
    }
    case WM_MOUSEMOVE:
    case WM_LBUTTONDOWN:
    case WM_LBUTTONUP: {
        if (!pick->ready)
            return 0;
        POINT p = {GET_X_LPARAM(lp), GET_Y_LPARAM(lp)};
        if (!ClientToScreen(w, &p)) {
            pick->status = CAPTURE;
            return 0;
        }
        pick->p = p;
        if (msg == WM_LBUTTONDOWN) {
            pick->tracking = TRUE;
            pick->start = p;
            pick->dragged = FALSE;
            SetCapture(w);
        }
        if (pick->tracking &&
            hypot(p.x - pick->start.x, p.y - pick->start.y) > 5.0 * GetDpiForWindow(w) / 96)
            pick->dragged = TRUE;
        if (msg == WM_LBUTTONUP && pick->tracking) {
            if (pick->cancelling)
                pick->status = CANCEL;
            else if (!pick->dragged && at(&pick->layout, p) && GetCapture() == w)
                pick->status = OK;
            pick->tracking = FALSE;
            ReleaseCapture();
        }
        pick->until = GetTickCount64() + 30000;
        redraw();
        return 0;
    }
    }
    return DefWindowProcW(w, msg, wp, lp);
}
int rc_pick(double *x, double *y) {
    LONG version = epoch;
    Picker state = {0};
    state.status = WAITING;
    if (pick || !dpi() || !monitors(&state.layout) || !GetCursorPos(&state.p))
        return CAPTURE;
    WNDCLASSW c = {0};
    c.lpfnWndProc = pickProc;
    c.hInstance = GetModuleHandleW(NULL);
    c.lpszClassName = L"RadiClick.Picker";
    c.hCursor = LoadCursorW(NULL, IDC_CROSS);
    if (!RegisterClassW(&c) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS)
        return CAPTURE;
    pick = &state;
    DWORD style = WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED;
    for (int i = 0; i < state.layout.n; i++) {
        RECT r = state.layout.screens[i].rect;
        // Expose one named picker window to Windows and accessibility clients.
        DWORD panelStyle = i == 0 ? (style & ~WS_EX_TOOLWINDOW) : style;
        HWND w = CreateWindowExW(panelStyle, c.lpszClassName, L"RadiClick - 选取位置", WS_POPUP, r.left, r.top, r.right - r.left,
                                 r.bottom - r.top, NULL, NULL, c.hInstance, NULL);
        state.panels[i] = w;
        if (!w || !SetLayeredWindowAttributes(w, 0, 52, LWA_ALPHA))
            goto done;
    }
    state.tip = CreateWindowExW(style | WS_EX_NOACTIVATE, c.lpszClassName, L"", WS_POPUP, 0, 0, 1, 1,
                                NULL, NULL, c.hInstance, NULL);
    if (!state.tip || !SetLayeredWindowAttributes(state.tip, 0, 218, LWA_ALPHA))
        goto done;
    for (int i = 0; i < state.layout.n; i++) {
        HWND w = state.panels[i];
        RECT actual;
        ShowWindow(w, SW_SHOWNOACTIVATE);
        UpdateWindow(w);
        if (!IsWindowVisible(w) || !GetWindowRect(w, &actual) ||
            !EqualRect(&actual, &state.layout.screens[i].rect))
            goto done;
    }
    SetForegroundWindow(state.panels[0]);
    SetFocus(state.panels[0]);
    redraw();
    state.until = GetTickCount64() + 30000;
    while (state.status == WAITING) {
        if (version != epoch) {
            state.status = LAYOUT;
            break;
        }
        if (!own(GetForegroundWindow()) || GetTickCount64() > state.until) {
            state.status = CANCEL;
            break;
        }
        if (!state.ready && !buttonDown())
            state.ready = TRUE;
        MSG msg;
        if (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) {
            if (msg.message == WM_QUIT) {
                PostQuitMessage((int)msg.wParam);
                state.status = CANCEL;
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        } else
            MsgWaitForMultipleObjects(0, NULL, FALSE, 60, QS_ALLINPUT);
    }
done:
    if (GetCapture() && own(GetCapture()))
        ReleaseCapture();
    if (state.tip)
        DestroyWindow(state.tip);
    for (int i = 0; i < state.layout.n; i++)
        if (state.panels[i])
            DestroyWindow(state.panels[i]);
    pick = NULL;
    *x = state.p.x;
    *y = state.p.y;
    return state.status == WAITING ? CAPTURE : state.status;
}
