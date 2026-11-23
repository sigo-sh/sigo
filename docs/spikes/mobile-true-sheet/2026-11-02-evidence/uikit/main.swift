import UIKit

// 独立 UIKit 对照：只有系统 sheet 和 UIButton，不包含 RN、Expo 或第三方库。
final class ProbeBus {
    static let shared = ProbeBus()
    var controller: ProbeController?
    var socket: URLSessionWebSocketTask?
    var animated = true
    var undimmed = false
    var customAnimator = false
    var wrapper = false
    var windowHost = false
    var interactive = false
    var customPresentation = false
    var releaseContainer = false
    var customDim = false
    func connect() {
        let connection = URLSession.shared.webSocketTask(with: URL(string: "ws://127.0.0.1:8094")!)
        socket = connection
        connection.resume()
        Task {
            do {
                while true {
                    let message = try await connection.receive()
                    guard case let .string(command) = message else { continue }
                    await MainActor.run {
                        switch command {
                        case "present": self.controller?.showSheet()
                        case "dismiss-button": (self.controller?.presentedViewController as? NativeSheet)?.closeSheet()
                        case "dismiss-all": self.controller?.dismiss(animated: self.animated)
                        case "no-animation": self.animated = false
                        case "animation": self.animated = true
                        case "dimmed-off": self.undimmed = true
                        case "system-dim": self.undimmed = false
                        case "custom-animator": self.customAnimator = true
                        case "system-animator": self.customAnimator = false
                        case "allow-wrapper": self.wrapper = true
                        case "no-wrapper": self.wrapper = false
                        case "window-host": self.windowHost = true
                        case "default-host": self.windowHost = false
                        case "interactive-on": self.interactive = true
                        case "interactive-off": self.interactive = false
                        case "custom-presentation": self.customPresentation = true
                        case "system-presentation": self.customPresentation = false
                        case "release-container": self.releaseContainer = true
                        case "keep-container": self.releaseContainer = false
                        case "custom-dim": self.customDim = true; self.undimmed = true
                        case "no-custom-dim": self.customDim = false
                        default: break
                        }
                    }
                }
            } catch { print("probe disconnected") }
        }
    }
    func record(_ name: String) {
        let entry: [String: Any] = ["event": name, "time": ProcessInfo.processInfo.systemUptime * 1000]
        guard let data = try? JSONSerialization.data(withJSONObject: entry), let socket = socket else { return }
        socket.send(.data(data)) { _ in }
    }
}

final class ProbeApplication: UIApplication {
    override func sendEvent(_ event: UIEvent) {
        for touch in event.allTouches ?? [] where touch.phase == .began || touch.phase == .ended || touch.phase == .cancelled {
            let point = touch.location(in: touch.window)
            let touchedClass = touch.view.map { String(describing: type(of: $0)) } ?? "nil"
            ProbeBus.shared.record("nativeTouch:\(touch.phase.rawValue):\(Int(point.x)),\(Int(point.y)):\(touchedClass)")
        }
        super.sendEvent(event)
    }
}

// 公共 API 对照：仅提供关闭 animator，不替换系统 presentation controller。
final class ClosingHitRegion: UIView {
    weak var moving: UIView?
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard let moving, let presentation = moving.layer.presentation() else { return false }
        let frame = presentation.convert(presentation.bounds, to: layer.presentation() ?? layer)
        return frame.contains(point)
    }
}

final class InteractionDismissAnimator: NSObject, UIViewControllerAnimatedTransitioning {
    var animator: UIViewPropertyAnimator?
    func transitionDuration(using context: UIViewControllerContextTransitioning?) -> TimeInterval { 0.5 }
    func animateTransition(using context: UIViewControllerContextTransitioning) {
        interruptibleAnimator(using: context).startAnimation()
    }
    func interruptibleAnimator(using context: UIViewControllerContextTransitioning) -> UIViewImplicitlyAnimating {
        if let animator { return animator }
        let moving = context.view(forKey: .from)!
        let shield = ClosingHitRegion(frame: context.containerView.bounds)
        shield.moving = moving
        shield.accessibilityIdentifier = "closing-sheet-hit-region"
        context.containerView.insertSubview(shield, belowSubview: moving)
        ProbeBus.shared.record("customAnimatorView:\(type(of:moving))")
        let animation = UIViewPropertyAnimator(duration: 0.5, curve: .easeInOut) {
            moving.transform = CGAffineTransform(translationX: 0, y: context.containerView.bounds.height - moving.frame.minY)
        }
        animation.isUserInteractionEnabled = true
        animation.addCompletion { _ in
            shield.removeFromSuperview()
            context.completeTransition(!context.transitionWasCancelled)
            moving.transform = .identity
        }
        animator = animation
        return animation
    }
}

// 独立呈现窗口：退出交互时保留原生动画，底层应用窗口继续接收触摸。
final class SheetWindow: UIWindow {
    var passThrough = false
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if passThrough { return nil }
        return super.hitTest(point, with: event)
    }
}

final class TimedInteraction: UIPercentDrivenInteractiveTransition {
    var displayLink: CADisplayLink?
    var began = 0.0
    override func startInteractiveTransition(_ transitionContext: UIViewControllerContextTransitioning) {
        super.startInteractiveTransition(transitionContext)
        ProbeBus.shared.record("interactiveStart")
        began = CACurrentMediaTime()
        let link = CADisplayLink(target: self, selector: #selector(tick))
        displayLink = link
        link.add(to: .main, forMode: .common)
    }
    @objc func tick() {
        let progress = min(1, (CACurrentMediaTime() - began) / 0.5)
        update(progress)
        if progress >= 1 { displayLink?.invalidate(); displayLink = nil; finish() }
    }
}

final class NativeSheet: UIViewController, UIViewControllerTransitioningDelegate {
    let interaction = TimedInteraction()
    var programmaticDismissal = false
    var dimView: UIView?
    func interactionControllerForDismissal(using animator: UIViewControllerAnimatedTransitioning) -> UIViewControllerInteractiveTransitioning? {
        ProbeBus.shared.interactive && programmaticDismissal ? interaction : nil
    }
    func presentationController(forPresented presented: UIViewController, presenting: UIViewController?, source: UIViewController) -> UIPresentationController? {
        guard ProbeBus.shared.customPresentation else { return nil }
        let controller = UISheetPresentationController(presentedViewController: presented, presenting: presenting)
        controller.detents = [.custom(identifier: .init("probe"), resolver: { $0.maximumDetentValue * 0.3 })]
        controller.prefersGrabberVisible = true
        return controller
    }
    weak var inputWindow: SheetWindow?
    weak var returnWindow: UIWindow?
    var didClose: (() -> Void)?
    func releaseInput() {
        guard inputWindow != nil else { return }
        inputWindow?.passThrough = true
        inputWindow?.isUserInteractionEnabled = false
        returnWindow?.makeKey()
        ProbeBus.shared.record("windowInputReleased")
    }
    let dismissal = InteractionDismissAnimator()
    func animationController(forDismissed dismissed: UIViewController) -> UIViewControllerAnimatedTransitioning? {
        ProbeBus.shared.record("customAnimatorRequested")
        if !programmaticDismissal { return nil }
        return dismissal
    }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let close = UIButton(type: .system)
        close.setTitle("Dismiss sheet", for: .normal)
        close.frame = CGRect(x: 30, y: 70, width: 330, height: 52)
        close.addTarget(self, action: #selector(closeSheet), for: .touchUpInside)
        view.addSubview(close)
    }
    @objc func closeSheet() {
        programmaticDismissal = true
        ProbeBus.shared.record("dismissRequested")
        if ProbeBus.shared.wrapper {
            UIView.animate(withDuration: 0.5, delay: 0, options: [.allowUserInteraction]) {
                self.dismiss(animated: ProbeBus.shared.animated)
            }
        } else {
            dismiss(animated: ProbeBus.shared.animated)
        }
    }
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        presentationController?.containerView?.isUserInteractionEnabled = true
        dimView?.isUserInteractionEnabled = true
        dimView?.alpha = 1
        ProbeBus.shared.record("willPresent")
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        ProbeBus.shared.record("didPresent")
    }
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        ProbeBus.shared.record("willDismiss")
        if programmaticDismissal { dimView?.isUserInteractionEnabled = false }
        if programmaticDismissal {
            transitionCoordinator?.animate(alongsideTransition: { _ in self.dimView?.alpha = 0 })
        } else if let coordinator = transitionCoordinator, coordinator.isInteractive {
            coordinator.notifyWhenInteractionChanges { context in
                if !context.isCancelled {
                    self.dimView?.isUserInteractionEnabled = false
                    UIView.animate(withDuration: context.transitionDuration * (1-context.percentComplete)) { self.dimView?.alpha = 0 }
                }
            }
        }
        if ProbeBus.shared.releaseContainer {
            presentationController?.containerView?.isUserInteractionEnabled = false
            ProbeBus.shared.record("containerInputReleased")
        }
        if let coordinator = transitionCoordinator, coordinator.isInteractive {
            coordinator.notifyWhenInteractionChanges { [weak self] context in
                if !context.isCancelled { self?.releaseInput() }
            }
        } else {
            releaseInput()
        }
    }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        ProbeBus.shared.record("didDismiss")
        dimView?.removeFromSuperview()
        inputWindow?.isHidden = true
        didClose?()
    }
}

final class ProbeController: UIViewController {
    var count = 0
    let counter = UILabel()
    var sheetWindow: SheetWindow?
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let title = UILabel(frame: CGRect(x: 20, y: 100, width: 350, height: 40))
        title.text = "Pure UIKit sheet probe"
        title.textAlignment = .center
        view.addSubview(title)
        let target = UIButton(type: .system)
        target.frame = CGRect(x: 30, y: 250, width: 330, height: 52)
        target.setTitle("Background action", for: .normal)
        target.addTarget(self, action: #selector(receiveTarget), for: .touchUpInside)
        view.addSubview(target)
        let covered = UIButton(type: .system)
        covered.frame = CGRect(x: 30, y: 730, width: 330, height: 52)
        covered.setTitle("Covered background action", for: .normal)
        covered.addTarget(self, action: #selector(receiveTarget), for: .touchUpInside)
        view.addSubview(covered)
        counter.frame = CGRect(x: 30, y: 310, width: 330, height: 40)
        counter.textAlignment = .center
        counter.text = "Received: 0"
        view.addSubview(counter)
        let present = UIButton(type: .system)
        present.frame = CGRect(x: 30, y: 360, width: 330, height: 52)
        present.setTitle("Present sheet", for: .normal)
        present.addTarget(self, action: #selector(showSheet), for: .touchUpInside)
        view.addSubview(present)
        ProbeBus.shared.controller = self
        ProbeBus.shared.connect()
    }
    @objc func receiveTarget() {
        count += 1
        counter.text = "Received: \(count)"
        ProbeBus.shared.record("targetPress")
    }
    @objc func showSheet() {
        guard presentedViewController == nil && sheetWindow == nil else { return }
        let sheet = NativeSheet()
        if ProbeBus.shared.customDim {
            let dim = UIView(frame: view.bounds)
            dim.backgroundColor = UIColor.black.withAlphaComponent(0.3)
            dim.addGestureRecognizer(UITapGestureRecognizer(target: sheet, action: #selector(NativeSheet.closeSheet)))
            view.addSubview(dim)
            sheet.dimView = dim
        }
        sheet.modalPresentationStyle = ProbeBus.shared.customPresentation ? .custom : .pageSheet
        if ProbeBus.shared.customAnimator { sheet.transitioningDelegate = sheet }
        sheet.sheetPresentationController?.detents = [.custom(identifier: .init("probe"), resolver: { $0.maximumDetentValue * 0.3 })]
        sheet.sheetPresentationController?.prefersGrabberVisible = true
        if ProbeBus.shared.undimmed { sheet.sheetPresentationController?.largestUndimmedDetentIdentifier = .init("probe") }
        if ProbeBus.shared.windowHost, let scene = view.window?.windowScene {
            let host = SheetWindow(windowScene: scene)
            let presenter = UIViewController()
            presenter.view.backgroundColor = .clear
            host.rootViewController = presenter
            host.backgroundColor = .clear
            host.windowLevel = .normal + 1
            sheet.returnWindow = view.window
            sheet.inputWindow = host
            sheet.didClose = { [weak self] in self?.sheetWindow = nil }
            sheetWindow = host
            host.makeKeyAndVisible()
            presenter.present(sheet, animated: true)
        } else {
            present(sheet, animated: true)
        }
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = ProbeController()
        self.window = window
        window.makeKeyAndVisible()
    }
}

final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, NSStringFromClass(ProbeApplication.self), NSStringFromClass(AppDelegate.self))
