// Standalone, passive test application. No event taps or input submission.
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>

@interface Receiver : NSView
@end
@implementation Receiver {
    NSInteger downs, ups, hits, misses, probes;
    NSString *last;
    NSMutableString *sequence;
    NSMutableArray<NSString *> *recent;
    BOOL shifted;
}
- (void)shiftWindow:(NSButton *)sender {
    NSPoint origin = self.window.frame.origin;
    origin.x += shifted ? -40 : 40;
    [self.window setFrameOrigin:origin];
    shifted = !shifted;
    sender.title = shifted ? @"移回原位" : @"右移 40 点";
    [self setNeedsDisplay:YES];
}
- (BOOL)isAccessibilityElement {
    return YES;
}
- (NSString *)accessibilityRole {
    return NSAccessibilityGroupRole;
}
- (NSString *)accessibilityLabel {
    NSWindow *w = self.window;
    NSPoint p = [w convertPointToScreen:NSMakePoint(124, 172)];
    BOOL front = [NSWindow windowNumberAtPoint:p belowWindowWithWindowNumber:0] == w.windowNumber;
    return
        [NSString stringWithFormat:@"接收窗 按下 %ld 抬起 %ld 命中 %ld 脱靶 %ld 顺序 %@ 事件 %@ 可见 %d "
                                   @"空间 %d A在前 %d 命中查询 %ld",
                                   (long)downs, (long)ups, (long)hits, (long)misses, sequence ?: @"",
                                   [recent componentsJoinedByString:@" / "] ?: @"",
                                   !!(w.occlusionState & NSWindowOcclusionStateVisible), w.onActiveSpace,
                                   front, (long)probes];
}
- (NSWindow *)accessibilityWindow {
    return self.window;
}
- (id)accessibilityHitTest:(NSPoint)point {
    probes++;
    for (NSView *child in self.subviews)
        if (NSPointInRect([self.window convertPointFromScreen:point], child.frame))
            return child;
    return self;
}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}
- (NSRect)target:(int)i {
    return NSMakeRect(34 + i * 204, 122, 180, 100);
}
- (void)record:(NSEvent *)e down:(BOOL)down {
    CGPoint p = CGEventGetLocation(e.CGEvent);
    NSInteger index = -1;
    for (int i = 0; i < 3; i++)
        if (NSPointInRect(e.locationInWindow, [self target:i]))
            index = i;
    if (down)
        downs++;
    else {
        ups++;
        if (!sequence)
            sequence = [NSMutableString string];
        [sequence appendString:index < 0 ? @"-" : @[ @"A", @"B", @"C" ][index]];
        if (index < 0)
            misses++;
        else
            hits++;
    }
    long long ms = (long long)(NSDate.date.timeIntervalSince1970 * 1000);
    last = [NSString stringWithFormat:@"%lld   %@   %@   X %.1f   Y %.1f", ms, down ? @"down" : @"up",
                                      index < 0 ? @"miss" : @[ @"A", @"B", @"C" ][index], p.x, p.y];
    if (!recent)
        recent = [NSMutableArray array];
    [recent addObject:last];
    if (recent.count > 6)
        [recent removeObjectAtIndex:0];
    printf("%s\n", last.UTF8String);
    fflush(stdout);
    [self setNeedsDisplay:YES];
}
- (void)mouseDown:(NSEvent *)event {
    [self record:event down:YES];
}
- (void)mouseUp:(NSEvent *)event {
    [self record:event down:NO];
}
- (void)drawRect:(NSRect)dirty {
    [NSColor.windowBackgroundColor setFill];
    NSRectFill(self.bounds);
    NSDictionary *style = @{
        NSForegroundColorAttributeName : NSColor.labelColor,
        NSFontAttributeName : [NSFont monospacedDigitSystemFontOfSize:15 weight:NSFontWeightMedium]
    };
    [@"RadiClick   /   选点时计数应为 0，按顺序测试 A、B、C" drawAtPoint:NSMakePoint(34, 256)
                                                          withAttributes:style];
    for (int i = 0; i < 3; i++) {
        NSRect r = [self target:i];
        [NSColor.systemBlueColor setFill];
        [[NSBezierPath bezierPathWithRoundedRect:r xRadius:20 yRadius:20] fill];
        CGPoint p = [self.window convertPointToScreen:NSMakePoint(NSMidX(r), NSMidY(r))];
        NSString *text =
            [NSString stringWithFormat:@"%@    %.0f, %.0f", @[ @"A", @"B", @"C" ][i], p.x,
                                       CGRectGetHeight(CGDisplayBounds(CGMainDisplayID())) - p.y];
        NSSize s = [text sizeWithAttributes:style];
        [text drawAtPoint:NSMakePoint(NSMidX(r) - s.width / 2, NSMidY(r) - s.height / 2)
            withAttributes:@{
                NSForegroundColorAttributeName : NSColor.whiteColor,
                NSFontAttributeName : style[NSFontAttributeName]
            }];
    }
    [[NSString stringWithFormat:@"按下 %ld     抬起 %ld     命中 %ld     脱靶 %ld", (long)downs,
                                (long)ups, (long)hits, (long)misses] drawAtPoint:NSMakePoint(34, 72)
                                                                  withAttributes:style];
    [last drawAtPoint:NSMakePoint(34, 30) withAttributes:style];
}
@end
int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        NSWindow *w =
            [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 656, 310)
                                        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                                          backing:NSBackingStoreBuffered
                                            defer:NO];
        w.title = @"RadiClick · 原生靶场";
        w.contentView = [Receiver new];
        NSButton *shift = [NSButton buttonWithTitle:@"右移 40 点"
                                             target:w.contentView
                                             action:@selector(shiftWindow:)];
        shift.frame = NSMakeRect(505, 247, 119, 34);
        [w.contentView addSubview:shift];
        NSRect visible = NSScreen.mainScreen.visibleFrame;
        [w setFrameTopLeftPoint:NSMakePoint(NSMinX(visible) + 28, NSMaxY(visible) - 80)];
        w.level = NSFloatingWindowLevel;
        w.collectionBehavior =
            NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
        for (NSString *name in @[ NSWindowDidMoveNotification, NSWindowWillCloseNotification ]) {
            [NSNotificationCenter.defaultCenter
                addObserverForName:name
                            object:w
                             queue:nil
                        usingBlock:^(NSNotification *n) {
                          if ([n.name isEqual:NSWindowWillCloseNotification])
                              exit(0);
                          [((NSWindow *)n.object).contentView setNeedsDisplay:YES];
                        }];
        }
        [w makeKeyAndOrderFront:nil];
        [w orderFrontRegardless];
        [NSApp activate];
        [NSApp run];
    }
}
