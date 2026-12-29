// Standalone target. Only handles messages inside its own client rectangle.
#define UNICODE
#define _UNICODE
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <windowsx.h>
#include <stdio.h>
static int downs, ups, hits, misses;
static WCHAR last[180];
static RECT target(int i) {
    RECT r = {34 + 204 * i, 84, 214 + 204 * i, 184};
    return r;
}
static LRESULT CALLBACK receive(HWND w, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_LBUTTONDOWN:
    case WM_LBUTTONUP: {
        POINT p = {GET_X_LPARAM(lp), GET_Y_LPARAM(lp)};
        int index = -1;
        for (int i = 0; i < 3; i++) {
            RECT r = target(i);
            if (PtInRect(&r, p))
                index = i;
        }
        if (msg == WM_LBUTTONDOWN)
            downs++;
        else {
            ups++;
            if (index < 0)
                misses++;
            else
                hits++;
        }
        ClientToScreen(w, &p);
        FILETIME file;
        ULARGE_INTEGER now;
        GetSystemTimePreciseAsFileTime(&file);
        now.LowPart = file.dwLowDateTime;
        now.HighPart = file.dwHighDateTime;
        swprintf(last, 180, L"%llu    %ls    %lc    X %ld    Y %ld",
                 now.QuadPart / 10000 - 11644473600000ULL, msg == WM_LBUTTONDOWN ? L"down" : L"up",
                 index < 0 ? '?' : 'A' + index, p.x, p.y);
        wprintf(L"%ls\n", last);
        fflush(stdout);
        InvalidateRect(w, NULL, TRUE);
        return 0;
    }
    case WM_MOVE:
        InvalidateRect(w, NULL, TRUE);
        return 0;
    case WM_PAINT: {
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(w, &ps);
        SetBkMode(dc, TRANSPARENT);
        WCHAR label[140] = L"RadiClick   /   Select A, B, C. Counters should stay at 0 until dispatch.";
        TextOutW(dc, 34, 36, label, lstrlenW(label));
        HBRUSH brush = CreateSolidBrush(RGB(0, 102, 204));
        SetTextColor(dc, RGB(255, 255, 255));
        for (int i = 0; i < 3; i++) {
            RECT r = target(i);
            FillRect(dc, &r, brush);
            POINT pt = {r.left + 90, r.top + 50};
            ClientToScreen(w, &pt);
            swprintf(label, 140, L"%lc   %ld, %ld", 'A' + i, pt.x, pt.y);
            DrawTextW(dc, label, -1, &r, DT_CENTER | DT_SINGLELINE | DT_VCENTER);
        }
        DeleteObject(brush);
        SetTextColor(dc, RGB(20, 20, 22));
        swprintf(label, 140, L"Down %d      Up %d      Hit %d      Miss %d", downs, ups, hits, misses);
        TextOutW(dc, 34, 217, label, lstrlenW(label));
        TextOutW(dc, 34, 252, last, lstrlenW(last));
        EndPaint(w, &ps);
        return 0;
    }
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(w, msg, wp, lp);
}
int main(void) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    WNDCLASSW c = {0};
    c.hInstance = GetModuleHandleW(NULL);
    c.lpszClassName = L"RadiClickReceiver";
    c.lpfnWndProc = receive;
    c.hCursor = LoadCursorW(NULL, IDC_ARROW);
    c.hbrBackground = (HBRUSH)GetStockObject(WHITE_BRUSH);
    if (!RegisterClassW(&c))
        return 1;
    HWND w = CreateWindowW(c.lpszClassName, L"RadiClick / Native Target",
                           WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_VISIBLE, CW_USEDEFAULT,
                           CW_USEDEFAULT, 700, 390, NULL, NULL, c.hInstance, NULL);
    if (!w)
        return 1;
    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    return 0;
}
