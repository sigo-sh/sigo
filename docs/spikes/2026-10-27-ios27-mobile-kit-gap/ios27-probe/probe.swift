// SIGLA-1718 一次性几何探针：按启动参数摆一屏 → 2.5s 后把视图树（窗口坐标、圆角）写 JSON
import SwiftUI
import UIKit

let mode = ProcessInfo.processInfo.arguments.dropFirst().first ?? "controls"
var swiftUISizes: [String: [String: Double]] = [:]

func dump(_ v: UIView, _ win: UIWindow, depth: Int, out: inout [[String: Any]]) {
  let f = v.convert(v.bounds, to: win)
  if f.width >= 1 && f.height >= 1 && f.width.isFinite && f.height.isFinite && f.minX.isFinite && f.minY.isFinite && f.width < 5000 && depth < 40 {
    var d: [String: Any] = [
      "c": String(describing: type(of: v)), "d": depth,
      "x": f.minX, "y": f.minY, "w": f.width, "h": f.height,
      "r": v.layer.cornerRadius.isFinite ? v.layer.cornerRadius : -1,
    ]
    if v.layer.maskedCorners.rawValue != 15 { d["mc"] = v.layer.maskedCorners.rawValue }
    if let m = v.layer.mask { d["mask"] = String(describing: type(of: m)) }
    if let l = v as? UILabel, let t = l.text { d["t"] = t; d["fs"] = l.font.pointSize }
    if let b = v as? UIButton, let t = b.titleLabel?.text { d["t"] = t }
    out.append(d)
  }
  for s in v.subviews { dump(s, win, depth: depth + 1, out: &out) }
}

// SIGLA-1723：带阴影 / 滤镜的 layer 全量导出（thumb 阴影要原始 shadowOffset / Radius / Opacity / Color）
func dumpShadows(_ l: CALayer, _ win: UIWindow, owner: String, out: inout [[String: Any]]) {
  let own = (l.delegate as? UIView).map { String(describing: type(of: $0)) } ?? owner
  let hasFilters = !((l.filters ?? []).isEmpty) || l.compositingFilter != nil
  if l.shadowOpacity > 0 || hasFilters {
    let f = l.convert(l.bounds, to: win.layer)
    var c: [CGFloat] = [0, 0, 0, 0]
    if let sc = l.shadowColor, let rgb = sc.converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil), let comps = rgb.components { c = comps }
    out.append(["layer": String(describing: type(of: l)), "owner": own, "x": f.minX, "y": f.minY, "w": f.width, "h": f.height,
                "shadowOpacity": l.shadowOpacity, "shadowRadius": l.shadowRadius,
                "shadowOffset": [l.shadowOffset.width, l.shadowOffset.height], "shadowColor": c,
                "shadowPath": l.shadowPath != nil, "filters": (l.filters ?? []).map { String(describing: $0) },
                "compositingFilter": l.compositingFilter.map { String(describing: $0) } ?? ""])
  }
  for s in l.sublayers ?? [] { dumpShadows(s, win, owner: own, out: &out) }
}

func writeDump(_ tag: String) {
  var out: [[String: Any]] = []
  let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
  var wins: [[String: Any]] = []
  for sc in scenes {
    for w in sc.windows {
      var o: [[String: Any]] = []
      dump(w, w, depth: 0, out: &o)
      wins.append(["window": String(describing: type(of: w)), "level": w.windowLevel.rawValue, "views": o])
      out += o
    }
  }
  var shadows: [[String: Any]] = []
  for sc in scenes { for w in sc.windows { dumpShadows(w.layer, w, owner: String(describing: type(of: w)), out: &shadows) } }
  let doc: [String: Any] = ["mode": tag, "windows": wins, "swiftui": swiftUISizes, "shadows": shadows,
                            "screen": [UIScreen.main.bounds.width, UIScreen.main.bounds.height]]
  let data = try! JSONSerialization.data(withJSONObject: doc, options: [.prettyPrinted, .sortedKeys])
  let url = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("\(tag).json")
  try! data.write(to: url)
  print("DUMPED \(url.path)")
}

struct Measure: ViewModifier {
  let key: String
  func body(content: Content) -> some View {
    content.onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { r in
      swiftUISizes[key] = ["x": r.minX, "y": r.minY, "w": r.width, "h": r.height]
    }
  }
}
extension View { func m(_ k: String) -> some View { modifier(Measure(key: k)) } }

struct Controls: View {
  @State var on = true
  @State var off = false
  @State var seg = 0
  @State var v = 0.3
  @State var text = ""
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 10) {
        HStack { Toggle("", isOn: $on).labelsHidden().m("toggle.on"); Toggle("", isOn: $off).labelsHidden().m("toggle.off") }
        ForEach(Array([("mini", ControlSize.mini), ("small", .small), ("regular", .regular), ("large", .large), ("extraLarge", .extraLarge)].enumerated()), id: \.offset) { _, p in
          Picker("", selection: $seg) { Text("Cross").tag(0); Text("Isolated").tag(1); Text("Third").tag(2) }
            .pickerStyle(.segmented).controlSize(p.1).m("segmented.\(p.0)")
        }
        Slider(value: $v).m("slider")
        TextField("Plain", text: $text).m("textfield.plain")
        TextField("Rounded", text: $text).textFieldStyle(.roundedBorder).m("textfield.roundedBorder")
        Button("Regular") {}.buttonStyle(.bordered).m("button.bordered.regular")
        Button("Large") {}.buttonStyle(.glassProminent).controlSize(.large).m("button.glassProminent.large")
        Button { } label: { Image(systemName: "checkmark") }.buttonStyle(.glassProminent).controlSize(.large).m("button.glassProminent.symbol.large")
        Button { } label: { Image(systemName: "checkmark") }.buttonStyle(.glass).m("button.glass.symbol.regular")
        HStack(spacing: 24) {
          ForEach(Array([("regular", ControlSize.regular), ("large", .large), ("extraLarge", .extraLarge)].enumerated()), id: \.offset) { _, p in
            Button("Close", systemImage: "xmark") {}.labelStyle(.iconOnly).buttonStyle(.glass).buttonBorderShape(.circle).controlSize(p.1).m("glassCircle.\(p.0)")
          }
          Button("Done", systemImage: "checkmark") {}.labelStyle(.iconOnly).buttonStyle(.glassProminent).buttonBorderShape(.circle).controlSize(.large).m("glassProminentCircle.large")
        }
        Stepper("", value: $v).labelsHidden().m("stepper")
      }.padding(16)
    }
  }
}

// SIGLA-1723：浅色白底上 thumb 阴影。控件互相隔开 ≥ 60pt，阴影不叠；滑杆 tint 照 App 取前景色（浅色 = 黑）
struct Thumbs: View {
  @State var on = true
  @State var off = false
  @State var v = 0.5
  var body: some View {
    VStack(alignment: .leading, spacing: 64) {
      HStack(spacing: 80) { Toggle("", isOn: $on).labelsHidden().m("toggle.on"); Toggle("", isOn: $off).labelsHidden().m("toggle.off") }
      Slider(value: $v).tint(.primary).m("slider")
      Spacer()
    }
    .padding(.horizontal, 40).padding(.top, 120)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background(Color(uiColor: .systemBackground))
  }
}

final class UIKitControls: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    let sw = UISwitch(); sw.isOn = true
    let seg = UISegmentedControl(items: ["Cross", "Isolated"]); seg.selectedSegmentIndex = 0
    let sl = UISlider(); sl.value = 0.3
    let tf = UITextField(); tf.borderStyle = .roundedRect; tf.placeholder = "roundedRect"
    let sb = UISearchBar(); sb.placeholder = "Search"
    let stack = UIStackView(arrangedSubviews: [sw, seg, sl, tf, sb])
    stack.axis = .vertical; stack.alignment = .leading; stack.spacing = 16
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 20),
      stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
      stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
      seg.widthAnchor.constraint(equalTo: stack.widthAnchor), sl.widthAnchor.constraint(equalTo: stack.widthAnchor),
      tf.widthAnchor.constraint(equalTo: stack.widthAnchor), sb.widthAnchor.constraint(equalTo: stack.widthAnchor),
    ])
  }
}

final class Root: UIViewController {
  let menuButton = UIButton(configuration: .bordered())
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    menuButton.configuration?.title = "30D"
    let pick = (["7D", "30D", "90D", "All"]).map { t in UIAction(title: t, state: t == "30D" ? .on : .off) { _ in } }
    let acts = [UIAction(title: "Rename", image: UIImage(systemName: "pencil")) { _ in },
                UIAction(title: "Duplicate", image: UIImage(systemName: "doc.on.doc")) { _ in },
                UIAction(title: "Delete", image: UIImage(systemName: "trash"), attributes: .destructive) { _ in }]
    menuButton.menu = mode == "menu-actions" ? UIMenu(children: acts) : UIMenu(options: .singleSelection, children: pick)
    menuButton.showsMenuAsPrimaryAction = true
    menuButton.frame = CGRect(x: 20, y: 140, width: 90, height: 34)
    view.addSubview(menuButton)
  }
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.present() }
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { writeDump(mode) }
  }
  func present() {
    switch mode {
    case "alert":
      let a = UIAlertController(title: "A Short Title Is Best", message: "A message should be a short, complete sentence.", preferredStyle: .alert)
      a.addTextField { $0.placeholder = "Value" }
      a.addAction(UIAlertAction(title: "Default", style: .default))
      a.addAction(UIAlertAction(title: "Destructive", style: .destructive))
      a.addAction(UIAlertAction(title: "Cancel", style: .cancel))
      self.present(a, animated: true)
    case "alert-plain":
      let a = UIAlertController(title: "A Short Title Is Best", message: "A message should be a short, complete sentence.", preferredStyle: .alert)
      a.addAction(UIAlertAction(title: "Cancel", style: .cancel))
      a.addAction(UIAlertAction(title: "OK", style: .default))
      self.present(a, animated: true)
    case "actionsheet":
      let a = UIAlertController(title: "A Short Title Is Best", message: "A message should be a short, complete sentence.", preferredStyle: .actionSheet)
      a.addAction(UIAlertAction(title: "Destructive", style: .destructive))
      a.addAction(UIAlertAction(title: "Action 2", style: .default))
      a.addAction(UIAlertAction(title: "Cancel", style: .cancel))
      self.present(a, animated: true)
    case "sheet-medium", "sheet-large":
      let vc = UIViewController(); vc.view.backgroundColor = .clear
      let nav = UINavigationController(rootViewController: vc)
      vc.navigationItem.title = "Title"
      vc.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close)
      vc.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done)
      if let s = nav.sheetPresentationController {
        s.detents = mode == "sheet-medium" ? [.medium()] : [.large()]
        s.prefersGrabberVisible = true
      }
      self.present(nav, animated: true)
    case "menu", "menu-actions":
      // 私有 API：只在一次性探针里用，替代真实点按
      for i in menuButton.interactions {
        if let cm = i as? UIContextMenuInteraction {
          let sel = NSSelectorFromString("_presentMenuAtLocation:")
          if cm.responds(to: sel) { cm.perform(sel, with: NSValue(cgPoint: CGPoint(x: 45, y: 17))) }
        }
      }
    case "controls":
      let host = UIHostingController(rootView: Controls())
      host.modalPresentationStyle = .fullScreen
      self.present(host, animated: false)
    case "thumbs":
      let host = UIHostingController(rootView: Thumbs())
      host.modalPresentationStyle = .fullScreen
      self.present(host, animated: false)
    case "thumbs-sheet":
      let host = UIHostingController(rootView: Thumbs())
      host.sheetPresentationController?.detents = [.large()]
      self.present(host, animated: false)
    case "cuv":
      let host = UIHostingController(rootView: VStack(spacing: 0) {
        ContentUnavailableView("No open positions", systemImage: "tray", description: Text("Positions you open will show up here.")).m("cuv").frame(height: 400)
        Text("Positions you open will show up here.").font(.body).m("ref.body")
        Text("Positions you open will show up here.").font(.callout).m("ref.callout")
        Text("Positions you open will show up here.").font(.subheadline).m("ref.subheadline")
        Text("No open positions").font(.title2.bold()).m("ref.title2b")
        Text("No open positions").font(.title3.bold()).m("ref.title3b")
        // SIGLA-1727：说明行候选字号
        Text("Positions you open will show up here.").font(.title3).m("ref.title3")
        Text("Positions you open will show up here.").font(.title2).m("ref.title2")
        // SIGLA-1727：标题行候选（title3 bold 比实测窄 4pt，逐个排除字重 / 字号 / 字宽，命中的是加字距）
        Text("No open positions").font(.title3.weight(.heavy)).m("ref.title3h")
        Text("No open positions").font(.system(size: 20.5, weight: .bold)).m("ref.b205")
        Text("No open positions").font(.system(size: 21, weight: .bold)).m("ref.b21")
        Text("No open positions").font(.title3.bold()).tracking(0.25).m("ref.title3b.t025")
        Text("No open positions").font(.title3.bold().width(.expanded)).m("ref.title3b.exp")
        Spacer()
      })
      host.modalPresentationStyle = .fullScreen
      self.present(host, animated: false)
    case "cuv-fit":
      // SIGLA-1727：按 @expo/ui 的写法（Label + 空串标题）量固有高度，对应 Host matchContents
      let host = UIHostingController(rootView: VStack(spacing: 40) {
        ContentUnavailableView { Label("No open positions", systemImage: "tray") } description: { Text("Positions you open will show up here.") }
          .fixedSize(horizontal: false, vertical: true).background(Color.yellow.opacity(0.2)).m("cuv.titled")
        ContentUnavailableView { Label("", systemImage: "tray") } description: { Text("Positions you open will show up here.") }
          .fixedSize(horizontal: false, vertical: true).background(Color.yellow.opacity(0.2)).m("cuv.untitled")
        Spacer()
      })
      host.modalPresentationStyle = .fullScreen
      self.present(host, animated: false)
    case "uikit":
      let vc = UIKitControls(); vc.modalPresentationStyle = .fullScreen
      self.present(vc, animated: false)
    case "nav":
      let vc = UIViewController(); vc.view.backgroundColor = .systemBackground
      vc.navigationItem.title = "Preferences"
      vc.navigationItem.rightBarButtonItems = [UIBarButtonItem(image: UIImage(systemName: "ellipsis"), style: .plain, target: nil, action: nil),
                                               UIBarButtonItem(image: UIImage(systemName: "bell"), style: .plain, target: nil, action: nil)]
      let first = UIViewController(); first.view.backgroundColor = .systemBackground; first.title = "Back"
      let nav = UINavigationController(rootViewController: first)
      nav.pushViewController(vc, animated: false)
      nav.modalPresentationStyle = .fullScreen
      self.present(nav, animated: false)
    case "nav-root", "nav-large", "nav-sheet-push":
      let vc = UIViewController(); vc.view.backgroundColor = .systemBackground
      vc.navigationItem.title = "Preferences"
      vc.navigationItem.rightBarButtonItem = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), style: .plain, target: nil, action: nil)
      vc.navigationItem.leftBarButtonItem = UIBarButtonItem(image: UIImage(systemName: "xmark"), style: .plain, target: nil, action: nil)
      let nav: UINavigationController
      if mode == "nav-sheet-push" {
        let first = UIViewController(); first.view.backgroundColor = .systemBackground; first.title = "Back"
        nav = UINavigationController(rootViewController: first); vc.navigationItem.leftBarButtonItem = nil
        nav.pushViewController(vc, animated: false)
        nav.sheetPresentationController?.detents = [.large()]
      } else {
        nav = UINavigationController(rootViewController: vc)
        nav.modalPresentationStyle = .fullScreen
      }
      if mode == "nav-large" { nav.navigationBar.prefersLargeTitles = true; vc.navigationItem.largeTitleDisplayMode = .always }
      self.present(nav, animated: false)
    default: break
    }
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let ws = scene as? UIWindowScene else { return }
    let w = UIWindow(windowScene: ws)
    w.rootViewController = Root()
    w.makeKeyAndVisible()
    window = w
  }
}

final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(_ application: UIApplication, configurationForConnecting s: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let c = UISceneConfiguration(name: nil, sessionRole: s.role)
    c.delegateClass = SceneDelegate.self
    return c
  }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AppDelegate.self))
