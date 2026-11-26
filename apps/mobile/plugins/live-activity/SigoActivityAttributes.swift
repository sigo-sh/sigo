import ActivityKit
import Foundation

// 锁屏实时活动的属性。主 App（modules/live-activity）与 Widget Extension（plugins/live-activity）
// 各编译一份，两份必须逐字相同（src/live-activity.test.ts 核对）：push-to-start 的 attributes-type
// 按结构体名匹配。字段与 @sigo/notifications/contract 的 LiveActivityState 一致。
struct SigoActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// 汇总了几台电脑。
    var computers: Int
    var waiting: Int
    var working: Int
    var doneToday: Int
    /// 最前一条等你处理的密文（AES-256-GCM，iv | 密文 | tag，base64）；没有时为 nil。
    var front: String?
  }

  /// 账号层的安装号：解密最前一条时的附加数据。
  var installation: String
}
