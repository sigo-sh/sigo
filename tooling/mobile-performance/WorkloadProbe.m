// 只在 simulator 性能会话注入：测量真实 Fabric 主线程挂载事务，按回放窗口启停。
#import <UIKit/UIKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>

static IMP originalMount;
static Method mountMethod;
static NSMutableArray *samples;
static NSString *windowId;
static NSNumber *lastTick;
static BOOL active;
static dispatch_source_t poller;
static BOOL pending;
static BOOL stopped;
static NSUInteger pollErrors;
static NSUInteger droppedSamples;
static CFTimeInterval lastPollTime;

static void measuredMount(id self, SEL selector, const void *coordinator) {
  CFTimeInterval start = CACurrentMediaTime();
  ((void (*)(id, SEL, const void *))originalMount)(self, selector, coordinator);
  CFTimeInterval durationMs = (CACurrentMediaTime() - start) * 1000;
  if (active && samples.count >= 50000) droppedSamples++;
  if (active && samples.count < 50000) {
    [samples addObject:@{@"startSeconds": @(start), @"durationMs": @(durationMs), @"tickAtLastPoll": lastTick ?: @0, @"pollAgeMs": @((start - lastPollTime) * 1000)}];
  }
}
static void flushWindow(void) {
  if (!windowId) return;
  NSDictionary *report = @{@"window": windowId, @"samples": [samples copy], @"method": @"RCTMountingManager.performTransaction", @"pollPeriodMs": @100, @"pollErrors": @(pollErrors), @"droppedSamples": @(droppedSamples)};
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:@"http://127.0.0.1:9898/native-cost"]];
  request.HTTPMethod = @"POST";
  request.HTTPBody = [NSJSONSerialization dataWithJSONObject:report options:0 error:nil];
  [[NSURLSession.sharedSession dataTaskWithRequest:request] resume];
  windowId = nil;
  [samples removeAllObjects];
}
__attribute__((constructor)) static void install(void) {
  dispatch_async(dispatch_get_main_queue(), ^{
    mountMethod = class_getInstanceMethod(NSClassFromString(@"RCTMountingManager"), NSSelectorFromString(@"performTransaction:"));
    if (!mountMethod) { NSLog(@"SIGLA workload probe: Fabric method missing"); return; }
    originalMount = method_setImplementation(mountMethod, (IMP)measuredMount);
    samples = [NSMutableArray array];
    poller = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(poller, dispatch_time(DISPATCH_TIME_NOW, 0), 100 * NSEC_PER_MSEC, 10 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(poller, ^{
      if (pending) return;
      pending = YES;
      [[[NSURLSession sharedSession] dataTaskWithURL:[NSURL URLWithString:@"http://127.0.0.1:9898/native-status"] completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        NSDictionary *state = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        dispatch_async(dispatch_get_main_queue(), ^{
          pending = NO;
          if (stopped) return;
          // 请求失败不是服务端明确结束窗口；保留窗口并标记证据质量，禁止静默分段。
          if (error || ![state isKindOfClass:NSDictionary.class] || ![state[@"active"] isKindOfClass:NSNumber.class] || ![state[@"ticks"] isKindOfClass:NSNumber.class] || ![state[@"window"] isKindOfClass:NSString.class]) {
            if (active) pollErrors++;
            return;
          }
          lastPollTime = CACurrentMediaTime();
          NSString *nextWindow = [state[@"active"] boolValue] ? state[@"window"] : nil;
          if (windowId && ![windowId isEqualToString:nextWindow]) { active = NO; flushWindow(); }
          if (nextWindow && !windowId) { windowId = [nextWindow copy]; pollErrors = 0; droppedSamples = 0; }
          lastTick = state[@"ticks"];
          active = nextWindow != nil;
        });
      }] resume];
    });
    dispatch_resume(poller);
    // 有界兜底；正常会话结束还会重启 App，卸载整个注入库。
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 360 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      stopped = YES;
      active = NO;
      flushWindow();
      dispatch_source_cancel(poller);
      method_setImplementation(mountMethod, originalMount);
    });
  });
}
