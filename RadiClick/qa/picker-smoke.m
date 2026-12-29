// A local AppKit unit harness. Events go to this test process's queue only.
// It never calls the access request, AX targeting, or event submission code.
#import <AppKit/AppKit.h>
#import "../src-tauri/native/desktop.h"

static void localKey(unsigned short code) {
    NSEvent *event = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                      location:NSZeroPoint
                                 modifierFlags:0
                                     timestamp:NSProcessInfo.processInfo.systemUptime
                                  windowNumber:NSApp.keyWindow.windowNumber
                                       context:nil
                                    characters:@""
                   charactersIgnoringModifiers:@""
                                     isARepeat:NO
                                       keyCode:code];
    [NSApp postEvent:event atStart:NO];
}
static void localMouse(NSEventType type, NSPoint p) {
    NSEvent *event = [NSEvent mouseEventWithType:type
                                        location:p
                                   modifierFlags:0
                                       timestamp:NSProcessInfo.processInfo.systemUptime
                                    windowNumber:NSApp.keyWindow.windowNumber
                                         context:nil
                                     eventNumber:1
                                      clickCount:1
                                        pressure:0];
    [NSApp postEvent:event atStart:NO];
}
static void ignoreSignal(int code) { (void)code; }
int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        [NSApp finishLaunching];
        NSWindow *test = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 340, 140)
                                                     styleMask:NSWindowStyleMaskTitled
                                                       backing:NSBackingStoreBuffered
                                                         defer:NO];
        test.title = @"RadiClick · 选点层自检";
        [test center];
        [test makeKeyAndOrderFront:nil];
        [NSApp activate];
        if (!rc_watch(ignoreSignal))
            return 1;
        // Starting the harness from a background shell may leave it inactive.
        // Wait for activation so a rejected capture cannot pass as an Esc test.
        [test.contentView addSubview:[NSTextField labelWithString:@"点按窗口以开始选点自检"]];
        test.contentView.subviews.firstObject.frame = NSMakeRect(65, 55, 230, 25);
        NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 30;
        [NSTimer
            scheduledTimerWithTimeInterval:0.25
                                   repeats:YES
                                     block:^(NSTimer *timer) {
                                       if (!NSApp.active || !test.keyWindow) {
                                           if (NSProcessInfo.processInfo.systemUptime > deadline) {
                                               fprintf(stderr, "Test window was not activated.\n");
                                               exit(4);
                                           }
                                           return;
                                       }
                                       [timer invalidate];
                                       [test orderOut:nil];
                                       for (int i = 0; i < 5; ++i) {
                                           double x = 0, y = 0;
                                           __block BOOL injected = NO;
                                           [NSTimer
                                               scheduledTimerWithTimeInterval:0.09
                                                                      repeats:NO
                                                                        block:^(NSTimer *t) {
                                                                          if (![NSApp.keyWindow
                                                                                  isKindOfClass:
                                                                                      NSClassFromString(
                                                                                          @"RCPanel")])
                                                                              return;
                                                                          injected = YES;
                                                                          if (i == 0)
                                                                              localKey(53);
                                                                          if (i == 1) {
                                                                              localKey(124);
                                                                              localKey(36);
                                                                          }
                                                                          if (i >= 2) {
                                                                              localMouse(
                                                                                  NSEventTypeLeftMouseDown,
                                                                                  NSMakePoint(200, 220));
                                                                              if (i == 4)
                                                                                  localKey(53);
                                                                              if (i == 2)
                                                                                  localMouse(
                                                                                      NSEventTypeLeftMouseDragged,
                                                                                      NSMakePoint(255,
                                                                                                  220));
                                                                              localMouse(
                                                                                  NSEventTypeLeftMouseUp,
                                                                                  NSMakePoint(200, 220));
                                                                              if (i == 2)
                                                                                  localKey(53);
                                                                          }
                                                                        }];
                                           int status = rc_pick(&x, &y);
                                           fprintf(stderr, "case %d: status=%d expected=%d\n", i, status,
                                                   i % 2);
                                           if (!injected || status != i % 2)
                                               exit(2);
                                           for (NSWindow *w in NSApp.windows)
                                               if ([w isKindOfClass:NSClassFromString(@"RCPanel")] &&
                                                   w.visible)
                                                   exit(3);
                                       }
                                       exit(0);
                                     }];
        [NSApp run];
    }
}
