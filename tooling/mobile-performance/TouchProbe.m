// Simulator 专用注入探针，不进入 App target。原生触摸时间与校准色块均有界记录，默认 45 秒。
//
// 窗口可由两个环境变量放宽（SIGLA-661）：手动触摸校准 5 秒就够，而脚本化场景要先导航 + 等数据门
// 才开始做手势，45 秒会在手势前就耗尽。默认值保持原样，不传环境变量的调用者行为逐字不变。
//   SIGLA_TOUCH_PROBE_DELAY_SECONDS   探针安装前的等待（默认 5）
//   SIGLA_TOUCH_PROBE_WINDOW_SECONDS  安装后的记录时长（默认 45）
// 逐帧缓冲按 window × 130Hz 上界动态分配（iPhone 17 simulator 最高 120Hz，留余量），
// 写满即停止追加——样本不足由 analyze-frame-hitches.mjs 判该轮作废，绝不外推。
#import <UIKit/UIKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>

static FILE *output;
static UIWindow *overlay;
static CADisplayLink *displayLink;
static double started;
static NSInteger sequence;
static double *frameTimestamps;
static double *frameTargets;
static NSInteger frameCapacity;
static NSInteger frameCount;

static double probeSeconds(const char *name, double fallback) {
  const char *raw = getenv(name);
  if (!raw || !*raw) return fallback;
  double value = atof(raw);
  return value > 0 ? value : fallback;
}

@interface SiglaTouchProbe : NSObject
+ (void)frame:(CADisplayLink *)link;
@end
@implementation SiglaTouchProbe
+ (void)frame:(CADisplayLink *)link {
  if (frameCount < frameCapacity) {
    frameTimestamps[frameCount] = link.timestamp;
    frameTargets[frameCount] = link.targetTimestamp;
    frameCount += 1;
  }
  NSInteger next = (NSInteger)(link.timestamp - started);
  if (next == sequence) return;
  sequence = next;
  for (NSInteger bit = 0; bit < 6; bit++) {
    overlay.subviews[bit].backgroundColor = (sequence & (1 << bit)) ? UIColor.magentaColor : UIColor.greenColor;
  }
  fprintf(output, "{\"kind\":\"calibration\",\"sequence\":%ld,\"nativeSeconds\":%.9f,\"targetSeconds\":%.9f}\n", (long)sequence, link.timestamp, link.targetTimestamp);
  fflush(output);
}
@end

@implementation UIApplication (SiglaTouchProbe)
- (void)sigla_sendEvent:(UIEvent *)event {
  for (UITouch *touch in event.allTouches) {
    if (touch.phase != UITouchPhaseBegan) continue;
    CGPoint point = [touch locationInView:touch.window];
    fprintf(output, "{\"kind\":\"touch\",\"nativeSeconds\":%.9f,\"dispatchSeconds\":%.9f,\"x\":%.2f,\"y\":%.2f}\n", touch.timestamp, CACurrentMediaTime(), point.x, point.y);
    fflush(output);
  }
  [self sigla_sendEvent:event];
}
@end

__attribute__((constructor)) static void installProbe(void) {
  double delaySeconds = probeSeconds("SIGLA_TOUCH_PROBE_DELAY_SECONDS", 5);
  double windowSeconds = probeSeconds("SIGLA_TOUCH_PROBE_WINDOW_SECONDS", 45);
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delaySeconds * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    NSString *path = [NSHomeDirectory() stringByAppendingPathComponent:@"Documents/sigla-native-touch.ndjson"];
    output = fopen(path.fileSystemRepresentation, "w");
    if (!output) return;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
      if (![scene isKindOfClass:UIWindowScene.class]) continue;
      overlay = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
      break;
    }
    if (!overlay) { fclose(output); output = NULL; return; }
    overlay.frame = CGRectMake(4, 70, 48, 8);
    overlay.windowLevel = UIWindowLevelAlert + 1;
    overlay.userInteractionEnabled = NO;
    for (NSInteger bit = 0; bit < 6; bit++) {
      UIView *cell = [[UIView alloc] initWithFrame:CGRectMake(bit * 8, 0, 8, 8)];
      [overlay addSubview:cell];
    }
    overlay.hidden = NO;
    started = CACurrentMediaTime(); sequence = -1; frameCount = 0;
    frameCapacity = (NSInteger)(windowSeconds * 130);
    frameTimestamps = calloc((size_t)frameCapacity, sizeof(double));
    frameTargets = calloc((size_t)frameCapacity, sizeof(double));
    if (!frameTimestamps || !frameTargets) {
      free(frameTimestamps); frameTimestamps = NULL;
      free(frameTargets); frameTargets = NULL;
      fclose(output); output = NULL; return;
    }
    method_exchangeImplementations(class_getInstanceMethod(UIApplication.class, @selector(sendEvent:)), class_getInstanceMethod(UIApplication.class, @selector(sigla_sendEvent:)));
    displayLink = [CADisplayLink displayLinkWithTarget:SiglaTouchProbe.class selector:@selector(frame:)];
    [displayLink addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(windowSeconds * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      [displayLink invalidate]; displayLink = nil;
      overlay.hidden = YES; overlay = nil;
      method_exchangeImplementations(class_getInstanceMethod(UIApplication.class, @selector(sendEvent:)), class_getInstanceMethod(UIApplication.class, @selector(sigla_sendEvent:)));
      for (NSInteger index = 0; index < frameCount; index++) {
        fprintf(output, "{\"kind\":\"frame\",\"nativeSeconds\":%.9f,\"targetSeconds\":%.9f}\n", frameTimestamps[index], frameTargets[index]);
      }
      fclose(output); output = NULL;
      free(frameTimestamps); frameTimestamps = NULL;
      free(frameTargets); frameTargets = NULL;
    });
  });
}
