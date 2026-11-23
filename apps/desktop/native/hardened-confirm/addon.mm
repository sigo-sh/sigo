// 加固确认窗原生 addon（ADR-0275 §2–§4，规格 §4.6；SIGLA-2247）。
//
// main 进程加载，在 Electron 的 NSApp 里自绘 NSPanel。只负责画窗与判定一次点击是不是真人鼠标点的，
// 「放不放行」的结论由 main 的 JS 核心（src/main/hardenedConfirm/hardenedConfirm.ts）出。
// 与 JS 只交换 JSON 字符串，形状见 src/main/hardenedConfirm/addonContract.ts。
//
// 放宽按钮（允许一次 / 信任 / 添加）七条防线全满足才报 verified：
//   1. 原生 AppKit 窗；
//   2. 按钮与内容区不进 AX 树（setAccessibilityElement:NO，整棵子树）；
//   3. accessibilityPerformPress 恒返回 NO；
//   4. 按下、抬起都是 eventSourceUnixProcessID == 0 的鼠标事件，currentEvent 为 nil 不认；
//   5. 窗口在 .screenSaver 层级，点击时 CGWindowListCopyWindowInfo 确认整个窗上方没有他进程的可见窗口，
//      且 occlusionState 含 visible；
//   6. 按下与抬起落在同一按钮内，按下前 1 s 内收到过 source_pid == 0 的鼠标移动；
//   7. 出现 / 内容切换 / 遮挡变化后重新计时 1 s。
// 收紧按钮（拒绝 / 取消）、Esc、关窗任何来源都接受。放宽按钮没有键盘路径。

#include <node_api.h>

#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>

#include <string>

static const NSTimeInterval kArmDelay = 1.0;
static const NSTimeInterval kMoveWindow = 1.0;
static const CGFloat kPanelWidth = 460;

static napi_threadsafe_function gEmitter = nullptr;

static void Emit(NSDictionary *payload) {
  if (!gEmitter) return;
  NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
  if (!data) return;
  auto *json = new std::string((const char *)data.bytes, data.length);
  if (napi_call_threadsafe_function(gEmitter, json, napi_tsfn_nonblocking) != napi_ok) delete json;
}

static void CallJs(napi_env env, napi_value callback, void *, void *data) {
  auto *json = static_cast<std::string *>(data);
  if (env && callback) {
    napi_value arg, global;
    napi_create_string_utf8(env, json->c_str(), json->size(), &arg);
    napi_get_global(env, &global);
    napi_call_function(env, global, callback, 1, &arg, nullptr);
  }
  delete json;
}

static int64_t SourcePid(NSEvent *event) {
  CGEventRef cg = event.CGEvent;
  return cg ? CGEventGetIntegerValueField(cg, kCGEventSourceUnixProcessID) : -1;
}

/** 整棵子树都不进 AX 树（防线 2）。 */
static void HideFromAccessibility(NSView *view) {
  [view setAccessibilityElement:NO];
  for (NSView *child in view.subviews) HideFromAccessibility(child);
}

@class BHCPanel;

@interface BHCAxHiddenView : NSView
@end

@implementation BHCAxHiddenView
- (BOOL)isAccessibilityElement {
  return NO;
}
- (NSArray *)accessibilityChildren {
  return @[];
}
- (BOOL)isFlipped {
  return YES;
}
@end

/** 参数分组框：1 px separatorColor 边框 + 圆角；颜色随系统外观在 updateLayer 里重取。 */
@interface BHCFieldBox : BHCAxHiddenView
@end

@implementation BHCFieldBox
- (BOOL)wantsUpdateLayer {
  return YES;
}
- (void)updateLayer {
  self.layer.cornerRadius = 8;
  self.layer.borderWidth = 1;
  [self.effectiveAppearance performAsCurrentDrawingAppearance:^{
    self.layer.borderColor = NSColor.separatorColor.CGColor;
  }];
}
@end

@interface BHCButton : NSButton
@property(nonatomic, copy) NSString *buttonId;
@property(nonatomic) BOOL relaxing;
@property(nonatomic, weak) BHCPanel *panel;
@property(nonatomic, strong) NSEvent *downEvent;
@property(nonatomic) NSTimeInterval moveBeforeDown;
@end

@interface BHCPanel : NSPanel <NSWindowDelegate>
@property(nonatomic, copy) NSString *contentKey;
@property(nonatomic) NSTimeInterval armedAt;
@property(nonatomic) NSUInteger armGeneration;
@property(nonatomic) NSTimeInterval lastHardwareMove;
@property(nonatomic, strong) NSTextField *hintLabel;
@property(nonatomic, strong) NSTextField *queueLabel;
@property(nonatomic, strong) NSTextField *countdownLabel;
@property(nonatomic, copy) NSString *countdownTemplate;
@property(nonatomic) NSTimeInterval expiresAt;
@property(nonatomic, strong) NSTimer *countdownTimer;
@property(nonatomic, strong) NSMutableArray<BHCButton *> *relaxingButtons;
- (void)handlePress:(BHCButton *)button up:(NSEvent *)up inside:(BOOL)inside;
- (void)rejectButton:(NSString *)buttonId reason:(NSString *)reason;
- (void)noteMouseMove:(NSEvent *)event;
- (void)emit:(NSDictionary *)fields;
@end

@implementation BHCButton

// 防线 3：AXPress 一律不认（按钮本就不在 AX 树里，这是第二道）。
- (BOOL)accessibilityPerformPress {
  if (self.relaxing) [self.panel rejectButton:self.buttonId reason:@"accessibility_press"];
  return NO;
}
- (BOOL)isAccessibilityElement {
  return NO;
}
// 没有键盘路径：不当默认按钮、不进 Tab 链、不响应键等价。
- (BOOL)acceptsFirstResponder {
  return NO;
}
- (BOOL)canBecomeKeyView {
  return NO;
}
- (BOOL)performKeyEquivalent:(NSEvent *)event {
  return NO;
}
- (void)performClick:(id)sender {
}
// 后台 App 的窗口也要一次点中（否则第一下只激活窗口）；1 s 计时挡误点。
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
  return YES;
}

// 不走 NSButton 自带的跟踪循环：要同时拿到按下与抬起两个原生事件。
- (void)mouseDown:(NSEvent *)event {
  self.downEvent = event;
  self.moveBeforeDown = self.panel.lastHardwareMove;
  self.highlighted = YES;
}
- (void)mouseDragged:(NSEvent *)event {
  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  self.highlighted = self.downEvent != nil && NSPointInRect(point, self.bounds);
}
- (void)mouseUp:(NSEvent *)event {
  self.highlighted = NO;
  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  BOOL inside = self.downEvent != nil && NSPointInRect(point, self.bounds);
  [self.panel handlePress:self up:event inside:inside];
  self.downEvent = nil;
}
@end

@implementation BHCPanel

- (BOOL)canBecomeKeyWindow {
  return YES;
}
- (BOOL)canBecomeMainWindow {
  return NO;
}

/** 事件都带上当前内容键：JS 据此丢弃旧屏上的点击。 */
- (void)emit:(NSDictionary *)fields {
  NSMutableDictionary *payload = [fields mutableCopy];
  payload[@"contentKey"] = self.contentKey ?: @"";
  Emit(payload);
}

- (void)noteMouseMove:(NSEvent *)event {
  if (SourcePid(event) == 0) self.lastHardwareMove = event.timestamp;
}

- (void)sendEvent:(NSEvent *)event {
  switch (event.type) {
    case NSEventTypeMouseMoved:
    case NSEventTypeLeftMouseDragged:
      [self noteMouseMove:event];
      break;
    case NSEventTypeKeyDown:
      // 只有 Esc（= 拒绝），其余按键一律吞掉：没有 Enter / Tab + 空格路径。
      // 不认自动重复：长按 Esc 不能把排队里后面的请求一并拒掉。
      if (event.keyCode == 53 && !event.isARepeat) [self emit:@{@"type" : @"dismiss"}];
      return;
    case NSEventTypeKeyUp:
      return;
    default:
      break;
  }
  [super sendEvent:event];
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
  [self emit:@{@"type" : @"dismiss"}];
  return NO;
}

- (void)windowDidChangeOcclusionState:(NSNotification *)notification {
  [self arm];
}

/** 防线 7：重新计时 1 s，期间放宽按钮置灰。 */
- (void)arm {
  self.armedAt = NSProcessInfo.processInfo.systemUptime + kArmDelay;
  NSUInteger generation = ++self.armGeneration;
  for (BHCButton *button in self.relaxingButtons) button.enabled = NO;
  __weak BHCPanel *weakSelf = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kArmDelay * NSEC_PER_SEC)),
                 dispatch_get_main_queue(), ^{
                   BHCPanel *panel = weakSelf;
                   if (!panel || panel.armGeneration != generation) return;
                   for (BHCButton *button in panel.relaxingButtons) button.enabled = YES;
                 });
}

/** 防线 5：整个窗上方有没有他进程的可见窗口。 */
- (BOOL)isCoveredByOtherProcess {
  CFArrayRef windows = CGWindowListCopyWindowInfo(
      kCGWindowListOptionOnScreenAboveWindow | kCGWindowListExcludeDesktopElements,
      (CGWindowID)self.windowNumber);
  if (!windows) return YES;
  CGFloat primaryHeight = NSScreen.screens.firstObject.frame.size.height;
  NSRect frame = self.frame;
  CGRect mine = CGRectMake(frame.origin.x, primaryHeight - NSMaxY(frame), frame.size.width,
                           frame.size.height);
  pid_t me = getpid();
  BOOL covered = NO;
  for (NSDictionary *info in (__bridge NSArray *)windows) {
    if ([info[(__bridge NSString *)kCGWindowOwnerPID] intValue] == me) continue;
    if ([info[(__bridge NSString *)kCGWindowAlpha] doubleValue] <= 0) continue;
    CGRect bounds;
    if (!CGRectMakeWithDictionaryRepresentation(
            (__bridge CFDictionaryRef)info[(__bridge NSString *)kCGWindowBounds], &bounds))
      continue;
    if (CGRectIntersectsRect(bounds, mine)) {
      NSLog(@"[hardened-confirm] covered by pid=%@ layer=%@ bounds=%@",
            info[(__bridge NSString *)kCGWindowOwnerPID], info[(__bridge NSString *)kCGWindowLayer],
            NSStringFromRect(NSRectFromCGRect(bounds)));
      covered = YES;
      break;
    }
  }
  CFRelease(windows);
  return covered;
}

- (void)rejectButton:(NSString *)buttonId reason:(NSString *)reason {
  self.hintLabel.alphaValue = 1;
  [self emit:@{@"type" : @"rejected", @"button" : buttonId, @"reason" : reason}];
}

- (NSString *)rejectReasonFor:(BHCButton *)button up:(NSEvent *)up inside:(BOOL)inside {
  NSEvent *down = button.downEvent;
  if (!down || NSApp.currentEvent == nil) return @"no_event";
  if (SourcePid(down) != 0 || SourcePid(up) != 0) return @"not_hardware";
  if (!inside) return @"press_mismatch";
  if (down.timestamp < self.armedAt || NSProcessInfo.processInfo.systemUptime < self.armedAt)
    return @"too_early";
  NSTimeInterval move = button.moveBeforeDown;
  if (move <= 0 || move > down.timestamp || down.timestamp - move > kMoveWindow) {
    NSLog(@"[hardened-confirm] no_recent_move: last hardware move %.3fs before press, key=%d",
          move > 0 ? down.timestamp - move : -1.0, self.keyWindow);
    return @"no_recent_move";
  }
  if (!(self.occlusionState & NSWindowOcclusionStateVisible)) return @"not_visible";
  if ([self isCoveredByOtherProcess]) return @"covered";
  return nil;
}

- (void)handlePress:(BHCButton *)button up:(NSEvent *)up inside:(BOOL)inside {
  if (!button.relaxing) {
    // 收紧方向任何来源都接受（抬起在按钮外 = 用户反悔，不算）。
    if (inside)
      [self emit:@{@"type" : @"press", @"button" : button.buttonId, @"verified" : @NO}];
    return;
  }
  NSString *reason = [self rejectReasonFor:button up:up inside:inside];
  if (reason) {
    [self rejectButton:button.buttonId reason:reason];
    return;
  }
  [self emit:@{@"type" : @"press", @"button" : button.buttonId, @"verified" : @YES}];
}

- (void)tickCountdown {
  if (!self.countdownTemplate) return;
  NSTimeInterval left = MAX(0, self.expiresAt - NSDate.date.timeIntervalSince1970);
  int seconds = (int)ceil(left);
  NSString *time = [NSString stringWithFormat:@"%d:%02d", seconds / 60, seconds % 60];
  self.countdownLabel.stringValue =
      [self.countdownTemplate stringByReplacingOccurrencesOfString:@"{time}" withString:time];
}

@end

// MARK: - 布局

// 稿 `web-desktop-confirm`（SIGLA-2266）：窗宽 460 · 内容区上下 16 左右 20 · 纵向间距 10 · 参数框内边距 10/12、字段间距 8 ·
// 按钮高 28、左右内边距 14、最小宽 80、间距 8 · 底部提示上方一条分隔线。配色全用 NSColor 语义色，跟系统外观走。
static const CGFloat kContentWidth = kPanelWidth - 40;
static const CGFloat kBoxPadX = 12;
static const CGFloat kBoxPadY = 10;
static const CGFloat kIconSize = 14;
static const CGFloat kIconGap = 6;
static const CGFloat kButtonHeight = 28;
static const CGFloat kButtonMinWidth = 80;
static const CGFloat kButtonPadX = 14;

static NSTextField *Label(NSString *text, NSFont *font, NSColor *color,
                          CGFloat width = kContentWidth) {
  NSTextField *label = [NSTextField wrappingLabelWithString:text ?: @""];
  label.font = font;
  label.textColor = color;
  label.selectable = NO;
  label.preferredMaxLayoutWidth = width;
  return label;
}

/** 行首图标 + 文字（后台命令一行的计时图标、污染 / 残余风险提示的警示图标）。 */
static NSView *IconRow(NSString *symbol, NSColor *iconColor, NSTextField *label) {
  NSImage *image = [NSImage imageWithSystemSymbolName:symbol accessibilityDescription:nil];
  NSImageView *icon = [NSImageView imageViewWithImage:image ?: [[NSImage alloc] init]];
  icon.symbolConfiguration =
      [NSImageSymbolConfiguration configurationWithPointSize:kIconSize - 2
                                                      weight:NSFontWeightMedium];
  icon.contentTintColor = iconColor;
  [icon.widthAnchor constraintEqualToConstant:kIconSize].active = YES;
  [icon.heightAnchor constraintEqualToConstant:kIconSize].active = YES;
  NSStackView *row = [NSStackView stackViewWithViews:@[ icon, label ]];
  row.orientation = NSUserInterfaceLayoutOrientationHorizontal;
  row.alignment = NSLayoutAttributeTop;
  row.spacing = kIconGap;
  return row;
}

/** 参数分组框：1 px separatorColor 边框、圆角，内边距 10 / 12，字段间距 8。 */
static NSView *FieldBox(NSArray<NSView *> *rows) {
  NSStackView *inner = [NSStackView stackViewWithViews:rows];
  inner.orientation = NSUserInterfaceLayoutOrientationVertical;
  inner.alignment = NSLayoutAttributeLeading;
  inner.spacing = 8;
  inner.edgeInsets = NSEdgeInsetsMake(kBoxPadY, kBoxPadX, kBoxPadY, kBoxPadX);
  inner.translatesAutoresizingMaskIntoConstraints = NO;
  BHCFieldBox *box = [[BHCFieldBox alloc] initWithFrame:NSZeroRect];
  box.wantsLayer = YES;
  box.translatesAutoresizingMaskIntoConstraints = NO;
  [box addSubview:inner];
  // 内栈四边钉死在框上：框高由内容撑开（NSBox 的 contentView 不参与 fittingSize，会溢出压住标题）。
  [NSLayoutConstraint activateConstraints:@[
    [inner.leadingAnchor constraintEqualToAnchor:box.leadingAnchor],
    [inner.trailingAnchor constraintEqualToAnchor:box.trailingAnchor],
    [inner.topAnchor constraintEqualToAnchor:box.topAnchor],
    [inner.bottomAnchor constraintEqualToAnchor:box.bottomAnchor],
    [box.widthAnchor constraintEqualToConstant:kContentWidth],
  ]];
  return box;
}

static NSView *Separator() {
  NSBox *line = [[NSBox alloc] init];
  line.boxType = NSBoxSeparator;
  line.translatesAutoresizingMaskIntoConstraints = NO;
  [line.widthAnchor constraintEqualToConstant:kContentWidth].active = YES;
  return line;
}

/** 弹在鼠标所在的那块屏中间：多屏时用户看的是那块，`-center` 只认主屏。 */
static NSPoint CenterOnPointerScreen(NSSize size) {
  NSPoint mouse = NSEvent.mouseLocation;
  NSScreen *target = NSScreen.mainScreen ?: NSScreen.screens.firstObject;
  for (NSScreen *screen in NSScreen.screens)
    if (NSMouseInRect(mouse, screen.frame, NO)) target = screen;
  NSRect area = target.visibleFrame;
  return NSMakePoint(NSMidX(area) - size.width / 2, NSMidY(area) - size.height / 2);
}

static BHCPanel *gPanel = nil;

static BHCPanel *EnsurePanel() {
  if (gPanel) return gPanel;
  BHCPanel *panel = [[BHCPanel alloc]
      initWithContentRect:NSMakeRect(0, 0, kPanelWidth, 200)
                styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                          NSWindowStyleMaskNonactivatingPanel
                  backing:NSBackingStoreBuffered
                    defer:NO];
  panel.delegate = panel;
  panel.title = @"";
  panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
                             NSWindowCollectionBehaviorFullScreenAuxiliary |
                             NSWindowCollectionBehaviorStationary;
  // 🔴 floatingPanel 会把 level 改回 NSFloatingWindowLevel，必须在它之后再设 .screenSaver（防线 5）。
  panel.floatingPanel = YES;
  panel.level = NSScreenSaverWindowLevel;
  panel.hidesOnDeactivate = NO;
  panel.becomesKeyOnlyIfNeeded = NO;
  panel.worksWhenModal = YES;
  panel.releasedWhenClosed = NO;
  panel.acceptsMouseMovedEvents = YES;
  panel.relaxingButtons = [NSMutableArray array];
  gPanel = panel;
  return panel;
}

static NSString *QueueText(NSDictionary *view) {
  id queue = view[@"queueLabel"];
  return [queue isKindOfClass:NSString.class] ? queue : @"";
}

static BOOL IsString(id value) {
  return [value isKindOfClass:NSString.class];
}

/** JS 侧构造的 view 也按契约校验：类型不对时抛 JS 异常，而不是在 AppKit 里抛 ObjC 异常拖垮 main。 */
static BOOL IsValidView(id view) {
  if (![view isKindOfClass:NSDictionary.class]) return NO;
  NSDictionary *v = view;
  if (!IsString(v[@"contentKey"]) || !IsString(v[@"title"]) || !IsString(v[@"rejectedHint"]) ||
      !IsString(v[@"footer"]))
    return NO;
  if (![v[@"sections"] isKindOfClass:NSArray.class] || ![v[@"buttons"] isKindOfClass:NSArray.class])
    return NO;
  for (id section in v[@"sections"])
    if (![section isKindOfClass:NSDictionary.class] || !IsString(section[@"text"])) return NO;
  for (id button in v[@"buttons"])
    if (![button isKindOfClass:NSDictionary.class] || !IsString(button[@"id"]) ||
        !IsString(button[@"title"]))
      return NO;
  id countdown = v[@"countdown"];
  if ([countdown isKindOfClass:NSDictionary.class] &&
      (!IsString(countdown[@"template"]) ||
       ![countdown[@"expiresAtMs"] isKindOfClass:NSNumber.class]))
    return NO;
  return YES;
}

static void Layout(BHCPanel *panel, NSDictionary *view) {
  BHCAxHiddenView *root = [[BHCAxHiddenView alloc] initWithFrame:NSMakeRect(0, 0, kPanelWidth, 10)];
  // 光标经过就记移动（防线 6），窗口不是 key 也要收到。
  [root addTrackingArea:[[NSTrackingArea alloc]
                            initWithRect:NSZeroRect
                                 options:NSTrackingMouseMoved | NSTrackingActiveAlways |
                                         NSTrackingInVisibleRect
                                   owner:panel
                                userInfo:nil]];

  NSStackView *stack = [NSStackView stackViewWithViews:@[]];
  stack.orientation = NSUserInterfaceLayoutOrientationVertical;
  stack.alignment = NSLayoutAttributeLeading;
  stack.spacing = 10;
  stack.edgeInsets = NSEdgeInsetsMake(16, 20, 16, 20);
  stack.translatesAutoresizingMaskIntoConstraints = NO;
  [root addSubview:stack];
  [NSLayoutConstraint activateConstraints:@[
    [stack.leadingAnchor constraintEqualToAnchor:root.leadingAnchor],
    [stack.trailingAnchor constraintEqualToAnchor:root.trailingAnchor],
    [stack.topAnchor constraintEqualToAnchor:root.topAnchor],
    [stack.bottomAnchor constraintEqualToAnchor:root.bottomAnchor],
    [root.widthAnchor constraintEqualToConstant:kPanelWidth],
  ]];

  NSColor *secondary = NSColor.secondaryLabelColor;
  NSTextField *title = Label(view[@"title"], [NSFont systemFontOfSize:16 weight:NSFontWeightSemibold],
                             NSColor.labelColor);
  // 排队计数常驻占位：计数出现 / 变化时只改文字、不重排（Present 里同一内容原地刷新）。
  panel.queueLabel = Label(QueueText(view), [NSFont systemFontOfSize:12], secondary);
  [panel.queueLabel setContentHuggingPriority:NSLayoutPriorityRequired
                               forOrientation:NSLayoutConstraintOrientationHorizontal];
  title.preferredMaxLayoutWidth = kPanelWidth - 100;
  NSStackView *header = [NSStackView stackViewWithViews:@[ title, panel.queueLabel ]];
  header.alignment = NSLayoutAttributeFirstBaseline;
  [stack addArrangedSubview:header];

  [panel.countdownTimer invalidate];
  panel.countdownTimer = nil;
  panel.countdownTemplate = nil;
  id countdown = view[@"countdown"];
  if ([countdown isKindOfClass:NSDictionary.class]) {
    panel.countdownTemplate = countdown[@"template"];
    panel.expiresAt = [countdown[@"expiresAtMs"] doubleValue] / 1000.0;
    panel.countdownLabel = Label(@"", [NSFont monospacedDigitSystemFontOfSize:11 weight:NSFontWeightRegular], secondary);
    [stack addArrangedSubview:panel.countdownLabel];
    [panel tickCountdown];
    panel.countdownTimer = [NSTimer timerWithTimeInterval:1.0
                                                   target:panel
                                                 selector:@selector(tickCountdown)
                                                 userInfo:nil
                                                  repeats:YES];
    [NSRunLoop.mainRunLoop addTimer:panel.countdownTimer forMode:NSRunLoopCommonModes];
  }

  // 相邻的 boxed 段收进同一个参数框；其余段落直接排在框下。
  NSMutableArray<NSView *> *boxRows = [NSMutableArray array];
  void (^flushBox)(void) = ^{
    if (boxRows.count == 0) return;
    [stack addArrangedSubview:FieldBox([boxRows copy])];
    [boxRows removeAllObjects];
  };
  for (NSDictionary *section in view[@"sections"]) {
    BOOL boxed = [section[@"boxed"] boolValue];
    if (!boxed) flushBox();
    id label = section[@"label"];
    id icon = section[@"icon"];
    BOOL hasIcon = [icon isKindOfClass:NSString.class];
    CGFloat width = (boxed ? kContentWidth - 2 * kBoxPadX : kContentWidth) -
                    (hasIcon ? kIconSize + kIconGap : 0);
    NSFont *font = [section[@"monospace"] boolValue]
                       ? [NSFont monospacedSystemFontOfSize:12 weight:NSFontWeightRegular]
                       : [NSFont systemFontOfSize:13];
    NSColor *color = [section[@"warning"] boolValue] ? NSColor.systemOrangeColor : NSColor.labelColor;
    NSTextField *text = Label(section[@"text"], font, color, width);
    NSView *body = text;
    if ([icon isEqual:@"timer"]) body = IconRow(@"timer", secondary, text);
    else if ([icon isEqual:@"warning"])
      body = IconRow(@"exclamationmark.triangle", NSColor.systemOrangeColor, text);
    NSView *row = body;
    if ([label isKindOfClass:NSString.class]) {
      NSStackView *block = [NSStackView stackViewWithViews:@[
        Label(label, [NSFont systemFontOfSize:11 weight:NSFontWeightMedium], secondary, width), body
      ]];
      block.orientation = NSUserInterfaceLayoutOrientationVertical;
      block.alignment = NSLayoutAttributeLeading;
      block.spacing = 2;
      row = block;
    }
    if (boxed) [boxRows addObject:row];
    else [stack addArrangedSubview:row];
  }
  flushBox();

  panel.hintLabel = Label(view[@"rejectedHint"], [NSFont systemFontOfSize:12], NSColor.systemRedColor);
  // 常驻占位、只切透明度：出现时不改窗高（否则底部那句被裁掉）。
  panel.hintLabel.alphaValue = 0;

  [panel.relaxingButtons removeAllObjects];
  // 按钮行：leading 的（信任这台电脑）在最左，弹性空白，其余按给定顺序靠右（拒绝 · 允许一次）。
  NSMutableArray<NSView *> *leading = [NSMutableArray array];
  NSMutableArray<NSView *> *trailing = [NSMutableArray array];
  CGFloat leadingWidth = 0, trailingWidth = 0;
  for (NSDictionary *spec in view[@"buttons"]) {
    BHCButton *button = [BHCButton buttonWithTitle:spec[@"title"] target:nil action:nil];
    button.buttonId = spec[@"id"];
    button.relaxing = ![button.buttonId isEqualToString:@"deny"];
    button.panel = panel;
    button.keyEquivalent = @"";
    button.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
    button.bezelStyle = NSBezelStyleFlexiblePush;
    button.translatesAutoresizingMaskIntoConstraints = NO;
    [button.heightAnchor constraintEqualToConstant:kButtonHeight].active = YES;
    CGFloat textWidth = ceil([button.title sizeWithAttributes:@{NSFontAttributeName : button.font}].width);
    CGFloat width = MAX(kButtonMinWidth, textWidth + 2 * kButtonPadX);
    [button.widthAnchor constraintEqualToConstant:width].active = YES;
    if ([spec[@"primary"] boolValue]) button.bezelColor = NSColor.controlAccentColor;
    if (button.relaxing) [panel.relaxingButtons addObject:button];
    if ([spec[@"leading"] boolValue]) {
      [leading addObject:button];
      leadingWidth += width + (leading.count > 1 ? 8 : 0);
    } else {
      [trailing addObject:button];
      trailingWidth += width + (trailing.count > 1 ? 8 : 0);
    }
  }
  NSStackView *(^row)(NSArray<NSView *> *, BOOL) = ^NSStackView *(NSArray<NSView *> *views, BOOL right) {
    NSView *spacer = [[NSView alloc] init];
    [spacer setContentHuggingPriority:NSLayoutPriorityDefaultLow
                       forOrientation:NSLayoutConstraintOrientationHorizontal];
    NSMutableArray<NSView *> *all = [NSMutableArray array];
    if (right) [all addObject:spacer];
    [all addObjectsFromArray:views];
    if (!right) [all addObject:spacer];
    NSStackView *r = [NSStackView stackViewWithViews:all];
    r.spacing = 8;
    r.alignment = NSLayoutAttributeCenterY;
    [r.widthAnchor constraintEqualToConstant:kContentWidth].active = YES;
    return r;
  };
  NSView *buttons;
  if (leading.count == 0 || leadingWidth + 8 + trailingWidth <= kContentWidth) {
    NSView *spacer = [[NSView alloc] init];
    [spacer setContentHuggingPriority:NSLayoutPriorityDefaultLow
                       forOrientation:NSLayoutConstraintOrientationHorizontal];
    NSMutableArray<NSView *> *all = [NSMutableArray arrayWithArray:leading];
    [all addObject:spacer];
    [all addObjectsFromArray:trailing];
    NSStackView *single = [NSStackView stackViewWithViews:all];
    single.spacing = 8;
    single.alignment = NSLayoutAttributeCenterY;
    [single.widthAnchor constraintEqualToConstant:kContentWidth].active = YES;
    buttons = single;
  } else {
    // 长译文三钮一行放不下：leading（信任这台电脑）单独一行在上，拒绝 · 允许一次靠右在下——不截字、不叠放。
    NSStackView *twoRows = [NSStackView stackViewWithViews:@[ row(leading, NO), row(trailing, YES) ]];
    twoRows.orientation = NSUserInterfaceLayoutOrientationVertical;
    twoRows.spacing = 8;
    buttons = twoRows;
  }
  // 稿：按钮行上方多 6（10 + 6）。
  if (stack.arrangedSubviews.lastObject)
    [stack setCustomSpacing:16 afterView:stack.arrangedSubviews.lastObject];
  [stack addArrangedSubview:buttons];
  [stack addArrangedSubview:panel.hintLabel];
  [stack addArrangedSubview:Separator()];
  [stack addArrangedSubview:Label(view[@"footer"], [NSFont systemFontOfSize:11], secondary)];

  HideFromAccessibility(root);
  panel.contentView = root;
  [root layoutSubtreeIfNeeded];
  NSSize size = root.fittingSize;
  NSRect frame = [panel frameRectForContentRect:NSMakeRect(0, 0, kPanelWidth, size.height)];
  NSPoint center = NSMakePoint(NSMidX(panel.frame), NSMidY(panel.frame));
  BOOL wasVisible = panel.visible;
  [panel setFrame:frame display:NO];
  if (wasVisible)
    [panel setFrameOrigin:NSMakePoint(center.x - frame.size.width / 2, center.y - frame.size.height / 2)];
  else
    [panel setFrameOrigin:CenterOnPointerScreen(frame.size)];
}

// MARK: - N-API

static std::string StringArg(napi_env env, napi_value value) {
  size_t length = 0;
  napi_get_value_string_utf8(env, value, nullptr, 0, &length);
  std::string out(length, '\0');
  napi_get_value_string_utf8(env, value, out.data(), length + 1, &length);
  return out;
}

static void ReleaseEmitter(void *) {
  if (gEmitter) napi_release_threadsafe_function(gEmitter, napi_tsfn_abort);
  gEmitter = nullptr;
}

static napi_value Init(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value callback;
  napi_get_cb_info(env, info, &argc, &callback, nullptr, nullptr);
  if (gEmitter) {
    napi_remove_env_cleanup_hook(env, ReleaseEmitter, nullptr);
    ReleaseEmitter(nullptr);
  }
  napi_value name;
  napi_create_string_utf8(env, "hardenedConfirmEvents", NAPI_AUTO_LENGTH, &name);
  napi_create_threadsafe_function(env, callback, nullptr, name, 0, 1, nullptr, nullptr, nullptr,
                                  CallJs, &gEmitter);
  // 不因为它拖住 App 退出；env 销毁时释放，退出过程中不再往已销毁的 env 投事件。
  napi_unref_threadsafe_function(env, gEmitter);
  napi_add_env_cleanup_hook(env, ReleaseEmitter, nullptr);
  return nullptr;
}

static napi_value Present(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value arg;
  napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr);
  std::string json = StringArg(env, arg);
  NSDictionary *view = [NSJSONSerialization
      JSONObjectWithData:[NSData dataWithBytes:json.data() length:json.size()]
                 options:0
                   error:nil];
  if (!IsValidView(view)) {
    napi_throw_type_error(env, nullptr, "present: invalid view JSON");
    return nullptr;
  }
  BHCPanel *panel = EnsurePanel();
  NSString *key = view[@"contentKey"];
  if (panel.visible && [key isEqualToString:panel.contentKey]) {
    // 同一内容（只是排队计数变了）：原地改字，不重建按钮、不重新计时——进行中的按下不受影响。
    panel.queueLabel.stringValue = QueueText(view);
    return nullptr;
  }
  panel.contentKey = key;
  Layout(panel, view);
  panel.level = NSScreenSaverWindowLevel;
  [panel orderFrontRegardless];
  [panel makeKeyWindow];
  [panel arm];
  return nullptr;
}

static napi_value Close(napi_env env, napi_callback_info info) {
  if (gPanel) {
    [gPanel.countdownTimer invalidate];
    gPanel.countdownTimer = nil;
    gPanel.contentKey = nil;
    [gPanel orderOut:nil];
  }
  return nullptr;
}

NAPI_MODULE_INIT() {
  napi_property_descriptor props[] = {
      {"init", nullptr, Init, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"present", nullptr, Present, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"close", nullptr, Close, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}
