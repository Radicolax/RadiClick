#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <stdatomic.h>
#import <os/log.h>
#include "desktop.h"

static atomic_uint epoch;
static atomic_bool inactive, locked, sleeping;
static Change changed;
static void invalidate(int code) {
    if (code != CLOCK)
        atomic_fetch_add(&epoch, 1);
    changed(code);
}
static void reconfigured(CGDirectDisplayID id_, CGDisplayChangeSummaryFlags flags, void *context) {
    (void)id_;
    (void)flags;
    (void)context;
    invalidate(DISPLAY);
}
int rc_watch(Change notify) {
    changed = notify;
    NSNotificationCenter *ws = NSWorkspace.sharedWorkspace.notificationCenter;
    for (NSString *name in @[
             NSWorkspaceWillSleepNotification, NSWorkspaceScreensDidSleepNotification,
             NSWorkspaceSessionDidResignActiveNotification, NSWorkspaceActiveSpaceDidChangeNotification,
             NSWorkspaceDidWakeNotification, NSWorkspaceScreensDidWakeNotification,
             NSWorkspaceSessionDidBecomeActiveNotification
         ]) {
        [ws addObserverForName:name
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *n) {
                      if ([n.name isEqual:NSWorkspaceSessionDidResignActiveNotification])
                          inactive = true;
                      if ([n.name isEqual:NSWorkspaceSessionDidBecomeActiveNotification])
                          inactive = false;
                      if ([n.name isEqual:NSWorkspaceWillSleepNotification] ||
                          [n.name isEqual:NSWorkspaceScreensDidSleepNotification])
                          sleeping = true;
                      if ([n.name isEqual:NSWorkspaceDidWakeNotification] ||
                          [n.name isEqual:NSWorkspaceScreensDidWakeNotification])
                          sleeping = false;
                      invalidate([n.name isEqual:NSWorkspaceActiveSpaceDidChangeNotification] ? SPACE
                                                                                              : SESSION);
                    }];
    }
    // Extra signal only. Never rely on a private key in the session dictionary.
    for (NSString *name in @[ @"com.apple.screenIsLocked", @"com.apple.screenIsUnlocked" ]) {
        [NSDistributedNotificationCenter.defaultCenter addObserverForName:name
                                                                   object:nil
                                                                    queue:nil
                                                               usingBlock:^(NSNotification *n) {
                                                                 locked = [n.name hasSuffix:@"IsLocked"];
                                                                 invalidate(SESSION);
                                                               }];
    }
    for (NSString *name in
         @[ NSSystemClockDidChangeNotification, NSSystemTimeZoneDidChangeNotification ]) {
        [NSNotificationCenter.defaultCenter addObserverForName:name
                                                        object:nil
                                                         queue:nil
                                                    usingBlock:^(NSNotification *n) {
                                                      (void)n;
                                                      invalidate(CLOCK);
                                                    }];
    }
    return CGDisplayRegisterReconfigurationCallback(reconfigured, NULL) == kCGErrorSuccess;
}

int rc_access(void) { return AXIsProcessTrustedWithOptions(NULL) && CGPreflightPostEventAccess(); }
void rc_request(void) {
    NSDictionary *options = @{(__bridge NSString *)kAXTrustedCheckOptionPrompt : @YES};
    AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options);
    [NSWorkspace.sharedWorkspace
        openURL:[NSURL URLWithString:@"x-apple.systempreferences:com.apple.preference.security?Privacy_"
                                     @"Accessibility"]];
}

static BOOL available(void) {
    NSDictionary *session = CFBridgingRelease(CGSessionCopyCurrentDictionary());
    NSString *front = NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier;
    return !inactive && !locked && !sleeping && front && ![front isEqual:@"com.apple.loginwindow"] &&
           [session[(__bridge NSString *)kCGSessionOnConsoleKey] boolValue] &&
           [session[(__bridge NSString *)kCGSessionLoginDoneKey] boolValue] &&
           !CGDisplayIsAsleep(CGMainDisplayID());
}
static BOOL pressed(void) {
    for (uint32_t i = 0; i < 5; i++)
        if (CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, i))
            return YES;
    return NO;
}
int rc_ready(void) {
    @autoreleasepool {
        if (!rc_access())
            return ACCESS;
        if (!available())
            return INACTIVE;
        CGEventFlags flags = CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState);
        if (pressed() ||
            (flags & (kCGEventFlagMaskShift | kCGEventFlagMaskControl | kCGEventFlagMaskAlternate |
                      kCGEventFlagMaskCommand | kCGEventFlagMaskSecondaryFn)))
            return BUSY;
        return OK;
    }
}

@interface RCIdentity : NSObject
@property pid_t pid;
@property(strong) NSDate *birth;
@property(strong) id windowRef;
@property CGRect bounds;
@property(strong) NSArray *layout;
@end
@implementation RCIdentity
@end

static NSArray *layoutAt(CGPoint pt, int *display) {
    CGDirectDisplayID ids[64];
    uint32_t count = 0;
    if (CGGetActiveDisplayList(64, ids, &count) || !count || count >= 64)
        return nil;
    NSMutableArray *result = [NSMutableArray array];
    *display = 0;
    for (uint32_t i = 0; i < count; i++) {
        CGDirectDisplayID d = ids[i];
        CGRect b = CGDisplayBounds(d);
        CGDisplayModeRef mode = CGDisplayCopyDisplayMode(d);
        if (!mode)
            return nil;
        [result addObject:@[
            @(d), @(CGDisplayIsMain(d)), [NSValue valueWithRect:b], @(CGDisplayRotation(d)),
            @(CGDisplayModeGetPixelWidth(mode)), @(CGDisplayModeGetPixelHeight(mode))
        ]];
        CGDisplayModeRelease(mode);
        if (CGRectContainsPoint(b, pt))
            *display = i + 1;
    }
    return *display ? result : nil;
}
static id attribute(AXUIElementRef element, CFStringRef key) {
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(element, key, &value) != kAXErrorSuccess)
        return nil;
    return CFBridgingRelease(value);
}
// Diagnostics contain only fixed stage names and numeric API errors. No window
// titles, content, app names, coordinates, process IDs or user input are logged.
static RCIdentity *unavailable(const char *stage, int error) {
    os_log_error(OS_LOG_DEFAULT, "RCCheck %{public}s (%{public}d)", stage, error);
    return nil;
}
static RCIdentity *identity(CGPoint pt, char *label, int *screen) {
    NSArray *layout = layoutAt(pt, screen);
    if (!layout)
        return unavailable("display", 0);
    if (!rc_access() || !available())
        return unavailable("session", 0);
    AXUIElementRef system = AXUIElementCreateSystemWide(), hit = NULL;
    if (!system)
        return unavailable("system", 0);
    // Allow the destination to initialise accessibility during a new pick.
    // The dispatch path keeps its independent 200 ms outer deadline.
    float timeout = label ? 0.45f : 0.15f;
    AXUIElementSetMessagingTimeout(system, timeout);
    AXError error = AXUIElementCopyElementAtPosition(system, pt.x, pt.y, &hit);
    CFRelease(system);
    if (error || !hit)
        return unavailable("hit", error);
    id owner = CFBridgingRelease(hit);
    pid_t pid = 0;
    error = AXUIElementGetPid((__bridge AXUIElementRef)owner, &pid);
    if (error || pid <= 1)
        return unavailable("owner", error);
    if (pid == getpid())
        return unavailable("overlay", 0);
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    if (!app.launchDate || !app.localizedName || app.terminated)
        return unavailable("process", 0);
    if (app.activationPolicy != NSApplicationActivationPolicyRegular || [@[
            @"com.apple.loginwindow", @"com.apple.SecurityAgent", @"com.apple.systempreferences",
            @"com.apple.CoreServicesUIAgent"
        ] containsObject:app.bundleIdentifier ?: @""])
        return unavailable("protected", 0);
    AXUIElementSetMessagingTimeout((__bridge AXUIElementRef)owner, timeout);
    id win = attribute((__bridge AXUIElementRef)owner, kAXWindowAttribute);
    if (!win && [attribute((__bridge AXUIElementRef)owner, kAXRoleAttribute) isEqual:@"AXWindow"])
        win = owner;
    if (!win) {
        // Some accessible views publish only a top-level element. Require
        // an actual window from the same process, never a guessed key window.
        id top = attribute((__bridge AXUIElementRef)owner, kAXTopLevelUIElementAttribute);
        if (top && CFGetTypeID((__bridge CFTypeRef)top) == AXUIElementGetTypeID() &&
            [attribute((__bridge AXUIElementRef)top, kAXRoleAttribute) isEqual:@"AXWindow"])
            win = top;
    }
    if (!win || CFGetTypeID((__bridge CFTypeRef)win) != AXUIElementGetTypeID())
        return unavailable("window", 0);
    AXUIElementRef w = (__bridge AXUIElementRef)win;
    pid_t windowPid = 0;
    error = AXUIElementGetPid(w, &windowPid);
    if (error || windowPid != pid)
        return unavailable("window-owner", error);
    AXUIElementSetMessagingTimeout(w, timeout);
    id p = attribute(w, kAXPositionAttribute), s = attribute(w, kAXSizeAttribute);
    CGRect frame = CGRectZero;
    if (!p || !s || CFGetTypeID((__bridge CFTypeRef)p) != AXValueGetTypeID() ||
        CFGetTypeID((__bridge CFTypeRef)s) != AXValueGetTypeID() ||
        !AXValueGetValue((__bridge AXValueRef)p, kAXValueCGPointType, &frame.origin) ||
        !AXValueGetValue((__bridge AXValueRef)s, kAXValueCGSizeType, &frame.size))
        return unavailable("geometry", 0);
    if (!CGRectContainsPoint(frame, pt))
        return unavailable("outside", 0);
    if (label && ![app.localizedName getCString:label maxLength:512 encoding:NSUTF8StringEncoding])
        return unavailable("name", 0);
    RCIdentity *r = [RCIdentity new];
    r.pid = pid;
    r.birth = app.launchDate;
    r.windowRef = win;
    r.bounds = frame;
    r.layout = layout;
    return r;
}
void *rc_identify(double x, double y, char label[512], int *display) {
    @autoreleasepool {
        return (__bridge_retained void *)identity(CGPointMake(x, y), label, display);
    }
}
int rc_same(void *handle, double x, double y) {
    @autoreleasepool {
        RCIdentity *old = (__bridge RCIdentity *)handle;
        int display;
        RCIdentity *cur = identity(CGPointMake(x, y), NULL, &display);
        if (!cur)
            return 0;
        if (![old.layout isEqual:cur.layout])
            return LAYOUT;
        return old.pid == cur.pid && [old.birth isEqual:cur.birth] &&
               CGRectEqualToRect(old.bounds, cur.bounds) &&
               CFEqual((__bridge CFTypeRef)old.windowRef, (__bridge CFTypeRef)cur.windowRef);
    }
}
void rc_release(void *handle) {
    if (handle)
        CFRelease(handle);
}

// AppKit uses bottom-left points; only drawing and window bounds need a flip.
static NSPoint appPoint(CGPoint p) {
    return NSMakePoint(p.x, CGRectGetHeight(CGDisplayBounds(CGMainDisplayID())) - p.y);
}
int rc_cover(void *window, double x, double y) {
    NSWindow *w = (__bridge NSWindow *)window;
    return w.visible && !w.miniaturized &&
           NSPointInRect(appPoint(CGPointMake(x, y)), NSInsetRect(w.frame, -1, -1));
}

@interface RCPanel : NSPanel
@end
@implementation RCPanel
- (BOOL)canBecomeKeyWindow {
    return YES;
}
@end

static void badge(NSString *text, NSPoint pos, CGFloat size) {
    NSDictionary *attributes = @{
        NSForegroundColorAttributeName : NSColor.whiteColor,
        NSFontAttributeName : [NSFont monospacedDigitSystemFontOfSize:size weight:NSFontWeightMedium]
    };
    NSSize s = [text sizeWithAttributes:attributes];
    NSRect b = NSMakeRect(round(pos.x - s.width / 2) - 13, round(pos.y - s.height / 2) - 8, s.width + 26,
                          s.height + 16);
    NSBezierPath *path = [NSBezierPath bezierPathWithRoundedRect:b xRadius:12 yRadius:12];
    BOOL opaque = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;
    [[NSColor colorWithRed:0.065 green:0.10 blue:0.18 alpha:opaque ? 1.0 : 0.9] setFill];
    [path fill];
    [[NSColor.whiteColor colorWithAlphaComponent:0.52] setStroke];
    [path stroke];
    [text drawAtPoint:NSMakePoint(b.origin.x + 13, b.origin.y + 8) withAttributes:attributes];
}
@interface RCSurface : NSView
@property CGPoint location;
@end
@implementation RCSurface
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}
- (void)drawRect:(NSRect)dirty {
    NSRect b = self.bounds;
    [[NSColor colorWithRed:0.03 green:0.1 blue:0.24 alpha:0.17] setFill];
    NSRectFillUsingOperation(dirty, NSCompositingOperationCopy);
    NSPoint p = [self.window convertPointFromScreen:appPoint(self.location)];
    if (!NSPointInRect(p, NSInsetRect(b, -0.1, -0.1)))
        return;
    CGFloat w = b.size.width, h = b.size.height;
    NSBezierPath *line = [NSBezierPath bezierPath];
    [line moveToPoint:NSMakePoint(p.x, 0)];
    [line lineToPoint:NSMakePoint(p.x, h)];
    [line moveToPoint:NSMakePoint(0, p.y)];
    [line lineToPoint:NSMakePoint(w, p.y)];
    [line appendBezierPathWithOvalInRect:NSMakeRect(p.x - 12, p.y - 12, 24, 24)];
    [[NSColor.blackColor colorWithAlphaComponent:.27] setStroke];
    line.lineWidth = 2.5;
    [line stroke];
    [[NSColor.whiteColor colorWithAlphaComponent:.96] setStroke];
    line.lineWidth = 1;
    [line stroke];
    badge(@"单击选取位置     方向键微调     回车确认     Esc 取消",
          NSMakePoint(w / 2, p.y > h - 110 ? 50 : h - 54), 14);
    badge([NSString stringWithFormat:@"X %.0f   Y %.0f", self.location.x, self.location.y],
          NSMakePoint(MAX(85, MIN(w - 85, p.x + (p.x > w - 185 ? -98 : 98))),
                      p.y < 62 ? p.y + 34 : p.y - 34),
          12);
}
@end

static CGPoint location(void) {
    CGEventRef e = CGEventCreate(NULL);
    if (!e)
        return CGPointMake(NAN, NAN);
    CGPoint p = CGEventGetLocation(e);
    CFRelease(e);
    return p;
}
static BOOL inScreens(CGPoint pt) {
    uint32_t count = 0;
    CGDirectDisplayID d;
    return CGGetDisplaysWithPoint(pt, 1, &d, &count) == kCGErrorSuccess && count == 1;
}
int rc_pick(double *x, double *y) {
    @autoreleasepool {
        unsigned generation = epoch;
        NSMutableArray<NSWindow *> *panels = [NSMutableArray array];
        BOOL cursorHidden = NO;
        @try {
            uint32_t count = 0;
            if (CGGetActiveDisplayList(0, NULL, &count) || !count || count != NSScreen.screens.count)
                return CAPTURE;
            for (NSScreen *screen in NSScreen.screens) {
                RCPanel *panel = [[RCPanel alloc] initWithContentRect:screen.frame
                                                            styleMask:NSWindowStyleMaskBorderless
                                                              backing:NSBackingStoreBuffered
                                                                defer:NO];
                if (!panel)
                    return CAPTURE;
                [panels addObject:panel];
                panel.releasedWhenClosed = NO;
                panel.hidesOnDeactivate = NO;
                panel.animationBehavior = NSWindowAnimationBehaviorNone;
                panel.opaque = NO;
                panel.hasShadow = NO;
                panel.backgroundColor = NSColor.clearColor;
                panel.level = CGWindowLevelForKey(kCGScreenSaverWindowLevelKey) - 1;
                panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
                                           NSWindowCollectionBehaviorFullScreenAuxiliary |
                                           NSWindowCollectionBehaviorStationary |
                                           NSWindowCollectionBehaviorIgnoresCycle;
                panel.ignoresMouseEvents = NO;
                panel.acceptsMouseMovedEvents = YES;
                panel.contentView = [[RCSurface alloc]
                    initWithFrame:NSMakeRect(0, 0, screen.frame.size.width, screen.frame.size.height)];
                [panel setFrame:screen.frame display:YES];
            }
            [NSApp activate];
            for (NSWindow *panel in panels)
                [panel orderFrontRegardless];
            [panels.firstObject makeKeyAndOrderFront:nil];
            for (NSWindow *panel in panels)
                if (!panel.visible || !panel.onActiveSpace ||
                    !NSEqualRects(panel.frame, panel.screen.frame))
                    return CAPTURE;
            [NSCursor hide];
            cursorHidden = YES;
            CGPoint pt = location(), down = CGPointZero, previous = CGPointMake(NAN, NAN);
            BOOL ready = !pressed(), tracking = NO, dragged = NO, cancelling = NO;
            NSTimeInterval until = NSProcessInfo.processInfo.systemUptime + 30;
            for (;;)
                @autoreleasepool {
                    if (epoch != generation)
                        return LAYOUT;
                    if (!NSApp.active || ![panels containsObject:NSApp.keyWindow] ||
                        NSProcessInfo.processInfo.systemUptime > until)
                        return CANCEL;
                    if (!CGPointEqualToPoint(previous, pt)) {
                        for (NSWindow *panel in panels) {
                            RCSurface *surface = (RCSurface *)panel.contentView;
                            surface.location = pt;
                            [surface setNeedsDisplay:YES];
                            [panel displayIfNeeded];
                        }
                        previous = pt;
                    }
                    NSEvent *e = [NSApp nextEventMatchingMask:NSEventMaskAny
                                                    untilDate:[NSDate dateWithTimeIntervalSinceNow:.05]
                                                       inMode:NSDefaultRunLoopMode
                                                      dequeue:YES];
                    if (!ready) {
                        ready = !pressed();
                        continue;
                    }
                    if (!e)
                        continue;
                    BOOL confirm = NO;
                    switch (e.type) {
                    case NSEventTypeKeyDown: {
                        switch (e.keyCode) {
                        case 53:
                            if (!tracking)
                                return CANCEL;
                            cancelling = YES;
                            break;
                        case 36:
                        case 76:
                            confirm = !tracking && !pressed();
                            break;
                        case 123:
                            pt.x--;
                            break;
                        case 124:
                            pt.x++;
                            break;
                        case 125:
                            pt.y++;
                            break;
                        case 126:
                            pt.y--;
                            break;
                        default:
                            continue;
                        }
                        if (!inScreens(pt))
                            pt = previous;
                        break;
                    }
                    case NSEventTypeMouseMoved:
                    case NSEventTypeLeftMouseDragged:
                    case NSEventTypeLeftMouseDown:
                    case NSEventTypeLeftMouseUp:
                        if (![panels containsObject:e.window] || !e.CGEvent) {
                            if (e.type == NSEventTypeMouseMoved)
                                continue;
                            return CANCEL;
                        }
                        pt = CGEventGetLocation(e.CGEvent);
                        if (e.type == NSEventTypeLeftMouseDown) {
                            tracking = YES;
                            dragged = NO;
                            down = pt;
                        }
                        if (tracking && hypot(pt.x - down.x, pt.y - down.y) > 5)
                            dragged = YES;
                        if (e.type == NSEventTypeLeftMouseUp) {
                            if (cancelling)
                                return CANCEL;
                            confirm = tracking && !dragged;
                            tracking = NO;
                        }
                        break;
                    case NSEventTypeRightMouseDown:
                    case NSEventTypeRightMouseUp:
                    case NSEventTypeKeyUp:
                        continue;
                    default:
                        [NSApp sendEvent:e];
                        continue;
                    }
                    until = NSProcessInfo.processInfo.systemUptime + 30;
                    if (confirm && generation == epoch && inScreens(pt)) {
                        *x = pt.x;
                        *y = pt.y;
                        return OK;
                    }
                }
        } @catch (NSException *exception) {
            return CAPTURE;
        } @finally {
            if (cursorHidden)
                [NSCursor unhide];
            for (NSWindow *panel in panels) {
                [panel orderOut:nil];
                [panel close];
            }
        }
    }
}
