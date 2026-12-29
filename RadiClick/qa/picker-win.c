#include "../src-tauri/native/windows.c"
#include <stdio.h>
// Only exercise the in-process picker. No mouse injection to the desktop.
static int mode, observed;
static POINT expected;
static void CALLBACK exercise(HWND hwnd, UINT msg, UINT_PTR id, DWORD time) {
    if (!pick || !pick->ready)
        return;
    KillTimer(NULL, id);
    HWND w = pick->panels[0];
    LPARAM xy = MAKELPARAM(214, 189);
    expected.x = 214 + (mode == 1);
    expected.y = 189;
    ClientToScreen(w, &expected);
    switch (mode) {
    case 0:
        pickProc(w, WM_LBUTTONDOWN, MK_LBUTTON, xy);
        pickProc(w, WM_LBUTTONUP, 0, xy);
        break;
    case 1:
        pickProc(w, WM_MOUSEMOVE, 0, xy);
        pickProc(w, WM_KEYDOWN, VK_RIGHT, 0);
        pickProc(w, WM_KEYDOWN, VK_RETURN, 0);
        break;
    case 2:
        pickProc(w, WM_KEYDOWN, VK_ESCAPE, 0);
        break;
    case 3:
        pickProc(w, WM_LBUTTONDOWN, MK_LBUTTON, xy);
        pickProc(w, WM_KEYDOWN, VK_ESCAPE, 0);
        pickProc(w, WM_LBUTTONUP, 0, xy);
        break;
    case 4:
        pickProc(w, WM_ACTIVATEAPP, FALSE, 0);
        break;
    }
    observed = pick->status;
}
int main(void) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    int fail = 0;
    for (mode = 0; mode < 5; mode++) {
        double x = 0, y = 0;
        observed = -10;
        UINT_PTR id = SetTimer(NULL, 0, 150, exercise);
        int result = rc_pick(&x, &y);
        KillTimer(NULL, id);
        printf("case=%d before_destroy=%d after_destroy=%d x=%.0f y=%.0f\n", mode, observed, result, x,
               y);
        fflush(stdout);
        if (observed != result || result != (mode < 2 ? OK : CANCEL) ||
            (result == OK && (x != expected.x || y != expected.y)))
            fail++;
    }
    return fail;
}
