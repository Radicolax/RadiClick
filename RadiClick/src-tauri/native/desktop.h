#pragma once
// All screen positions are in the platform's native input space. Handles own
// immutable window identity, never serialized or passed through the WebView.
typedef void (*Change)(int);
enum { DISPLAY = 1, SESSION = 2, CLOCK = 3, SPACE = 4 };
enum { OK = 1, CANCEL = 0, CAPTURE = -1, INACTIVE = -2, BUSY = -3, ACCESS = -4, LAYOUT = -5 };
int rc_watch(Change notify);
int rc_access(void);
void rc_request(void);
int rc_ready(void);
int rc_pick(double *x, double *y);
int rc_cover(void *window, double x, double y);
void *rc_identify(double x, double y, char label[512], int *display);
int rc_same(void *identity, double x, double y);
void rc_release(void *identity);
