//! 原生终端视图：NSView 子类，layer 是 CAMetalLayer；CADisplayLink（`NSView.displayLink`，macOS 14+）每个显示帧
//! 回调一次 `step:`，有变化才画；实现 NSTextInputClient，按键与输入法直接在这里收，编码成 PTY 字节交给调用方。
//!
//! 全部在主线程上（Electron 主进程的 JS 线程就是 Cocoa 主线程），状态用 `RefCell`，不加锁。
// NSTextInputClient 的方法名照抄 Objective-C 选择子。
#![allow(non_snake_case)]

use std::cell::{Cell, RefCell};

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObjectProtocol, Sel};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{
    NSEvent, NSEventModifierFlags, NSTextInputClient, NSView, NSWindowOrderingMode,
};
use objc2_foundation::{
    NSArray, NSAttributedString, NSAttributedStringKey, NSNotFound, NSPoint, NSRange,
    NSRangePointer, NSRect, NSRunLoop, NSRunLoopCommonModes, NSSize, NSString, NSUInteger,
};

use crate::canvas::Canvas;
use crate::keys::{Key, Mods, encode};
use crate::layout::{CssRect, fit_grid, view_frame};

/// 视图交给调用方（napi 层转 JS）的事。
pub enum ViewEvent {
    /// 一次按键 / 输入法提交编码好的 PTY 字节，`at` 是按键事件的时刻（系统启动以来的秒数，与
    /// `NSProcessInfo.systemUptime` 同一时钟），分段计时用。
    /// `handled` 是视图开始处理这次按键的时刻（同一时钟）。
    Input(Vec<u8>, f64, f64),
    Focus(bool),
    Error(String),
}

pub type Sink = Box<dyn Fn(ViewEvent)>;

/// 绘制节奏：显示帧回调里画（CADisplayLink），或差分帧一到就画（不等显示帧）。
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Pacing {
    DisplayLink,
    Immediate,
}

pub struct Ivars {
    canvas: RefCell<Option<Canvas>>,
    sink: RefCell<Option<Sink>>,
    marked: RefCell<String>,
    link: RefCell<Option<Retained<AnyObject>>>,
    pacing: Cell<Pacing>,
    /// interpretKeyEvents 期间是否已经有 insertText / doCommand 处理了这次按键。
    handled: Cell<bool>,
    mods: Cell<Mods>,
    /// 正在处理的按键事件时刻（秒）。
    key_at: Cell<f64>,
    handled_at: Cell<f64>,
}

/// DEC 私有模式 1（应用光标键）在差分帧模式位里的位置（ADR-0017 的 TRACKED_MODES 顺序第 0 位）。
const MODE_APP_CURSOR: u32 = 1;

fn string_of(object: &AnyObject) -> String {
    if let Some(string) = object.downcast_ref::<NSString>() {
        return string.to_string();
    }
    if let Some(attributed) = object.downcast_ref::<NSAttributedString>() {
        return attributed.string().to_string();
    }
    String::new()
}

fn command_key(selector: Sel) -> Option<(Key, bool)> {
    let name = selector.name().to_str().ok()?;
    Some(match name {
        "insertNewline:" | "insertLineBreak:" | "insertNewlineIgnoringFieldEditor:" => {
            (Key::Enter, false)
        }
        "deleteBackward:" | "deleteBackwardByDecomposingPreviousCharacter:" => {
            (Key::Backspace, false)
        }
        "deleteForward:" => (Key::Delete, false),
        "insertTab:" | "insertTabIgnoringFieldEditor:" => (Key::Tab, false),
        "insertBacktab:" => (Key::Tab, true),
        "cancelOperation:" => (Key::Escape, false),
        "moveUp:" => (Key::Up, false),
        "moveDown:" => (Key::Down, false),
        "moveLeft:" => (Key::Left, false),
        "moveRight:" => (Key::Right, false),
        "moveToBeginningOfLine:" | "scrollToBeginningOfDocument:" => (Key::Home, false),
        "moveToEndOfLine:" | "scrollToEndOfDocument:" => (Key::End, false),
        "scrollPageUp:" | "pageUp:" => (Key::PageUp, false),
        "scrollPageDown:" | "pageDown:" => (Key::PageDown, false),
        _ => return None,
    })
}

define_class!(
    // SAFETY: NSView 没有额外的子类化要求；TerminalView 不实现 Drop（资源在 detach 里释放）。
    #[unsafe(super(NSView))]
    #[thread_kind = MainThreadOnly]
    #[name = "SigoNativeTerminalView"]
    #[ivars = Ivars]
    pub struct TerminalView;

    impl TerminalView {
        #[unsafe(method(acceptsFirstResponder))]
        fn accepts_first_responder(&self) -> bool {
            true
        }

        #[unsafe(method(isFlipped))]
        fn is_flipped(&self) -> bool {
            true
        }

        #[unsafe(method(becomeFirstResponder))]
        fn become_first_responder(&self) -> bool {
            self.focus_changed(true);
            true
        }

        #[unsafe(method(resignFirstResponder))]
        fn resign_first_responder(&self) -> bool {
            self.focus_changed(false);
            true
        }

        #[unsafe(method(mouseDown:))]
        fn mouse_down(&self, _event: &NSEvent) {
            if let Some(window) = self.window() {
                window.makeFirstResponder(Some(self));
            }
        }

        #[unsafe(method(keyDown:))]
        fn key_down(&self, event: &NSEvent) {
            self.handle_key(event);
        }

        /// CADisplayLink 回调：每个显示帧一次。
        #[unsafe(method(step:))]
        fn step(&self, _link: &AnyObject) {
            self.render();
        }
    }

    unsafe impl NSObjectProtocol for TerminalView {}

    unsafe impl NSTextInputClient for TerminalView {
        #[unsafe(method(insertText:replacementRange:))]
        unsafe fn insertText_replacementRange(&self, string: &AnyObject, _range: NSRange) {
            let text = string_of(string);
            self.ivars().handled.set(true);
            self.ivars().marked.borrow_mut().clear();
            self.preedit_changed();
            if !text.is_empty() {
                self.send(&Key::Text(text), self.ivars().mods.get());
            }
        }

        #[unsafe(method(doCommandBySelector:))]
        unsafe fn doCommandBySelector(&self, selector: Sel) {
            self.ivars().handled.set(true);
            if let Some((key, shift)) = command_key(selector) {
                let mut mods = self.ivars().mods.get();
                mods.shift |= shift;
                self.send(&key, mods);
            }
        }

        #[unsafe(method(setMarkedText:selectedRange:replacementRange:))]
        unsafe fn setMarkedText_selectedRange_replacementRange(
            &self,
            string: &AnyObject,
            _selected: NSRange,
            _replacement: NSRange,
        ) {
            self.ivars().handled.set(true);
            *self.ivars().marked.borrow_mut() = string_of(string);
            self.preedit_changed();
        }

        #[unsafe(method(unmarkText))]
        fn unmarkText(&self) {
            self.ivars().marked.borrow_mut().clear();
            self.preedit_changed();
        }

        #[unsafe(method(selectedRange))]
        fn selectedRange(&self) -> NSRange {
            NSRange::new(NSNotFound as NSUInteger, 0)
        }

        #[unsafe(method(markedRange))]
        fn markedRange(&self) -> NSRange {
            let length = self.ivars().marked.borrow().encode_utf16().count();
            if length == 0 {
                NSRange::new(NSNotFound as NSUInteger, 0)
            } else {
                NSRange::new(0, length)
            }
        }

        #[unsafe(method(hasMarkedText))]
        fn hasMarkedText(&self) -> bool {
            !self.ivars().marked.borrow().is_empty()
        }

        #[unsafe(method_id(attributedSubstringForProposedRange:actualRange:))]
        unsafe fn attributedSubstringForProposedRange_actualRange(
            &self,
            _range: NSRange,
            _actual: NSRangePointer,
        ) -> Option<Retained<NSAttributedString>> {
            None
        }

        #[unsafe(method_id(validAttributesForMarkedText))]
        fn validAttributesForMarkedText(&self) -> Retained<NSArray<NSAttributedStringKey>> {
            NSArray::new()
        }

        /// 候选框贴着光标：返回光标格的屏幕矩形。
        #[unsafe(method(firstRectForCharacterRange:actualRange:))]
        unsafe fn firstRectForCharacterRange_actualRange(
            &self,
            _range: NSRange,
            _actual: NSRangePointer,
        ) -> NSRect {
            self.cursor_screen_rect()
        }

        #[unsafe(method(characterIndexForPoint:))]
        fn characterIndexForPoint(&self, _point: NSPoint) -> NSUInteger {
            NSNotFound as NSUInteger
        }
    }
);

impl TerminalView {
    pub fn new(mtm: MainThreadMarker, pacing: Pacing) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(Ivars {
            canvas: RefCell::new(None),
            sink: RefCell::new(None),
            marked: RefCell::new(String::new()),
            link: RefCell::new(None),
            pacing: Cell::new(pacing),
            handled: Cell::new(false),
            mods: Cell::new(Mods::default()),
            key_at: Cell::new(0.0),
            handled_at: Cell::new(0.0),
        });
        // SAFETY: NSView 的指定初始化方法。
        unsafe { msg_send![super(this), initWithFrame: NSRect::ZERO] }
    }

    /// 建 CAMetalLayer 与画布，挂进 `parent`（网页之上或之下），开 CADisplayLink。
    pub fn attach(
        &self,
        parent: &NSView,
        above: bool,
        font_size: f32,
        immediate_present: bool,
        sink: Sink,
    ) -> Result<(), String> {
        let dpr = parent
            .window()
            .map_or(2.0, |window| window.backingScaleFactor()) as f32;
        // SAFETY: CAMetalLayer 是 QuartzCore 的类，+layer 返回 autoreleased 新实例（Retained 接管）。
        let layer: Retained<AnyObject> = unsafe { msg_send![objc2::class!(CAMetalLayer), layer] };
        // SAFETY: 对 CAMetalLayer 设普通属性。
        unsafe {
            let _: () = msg_send![&layer, setContentsScale: f64::from(dpr)];
            let _: () = msg_send![&layer, setOpaque: true];
            let _: () = msg_send![self, setLayer: &*layer];
        }
        self.setWantsLayer(true);
        // SAFETY: layer 由视图持有，视图活得比画布久（detach 先丢画布）。
        let canvas = unsafe {
            Canvas::new(
                Retained::as_ptr(&layer).cast_mut().cast(),
                font_size,
                dpr,
                immediate_present,
            )
        }
        .map_err(|error| error.to_string())?;
        *self.ivars().canvas.borrow_mut() = Some(canvas);
        *self.ivars().sink.borrow_mut() = Some(sink);
        let ordering = if above {
            NSWindowOrderingMode::Above
        } else {
            NSWindowOrderingMode::Below
        };
        parent.addSubview_positioned_relativeTo(self, ordering, None);
        // SAFETY: -[NSView displayLinkWithTarget:selector:]（macOS 14+）；step: 由本类实现。
        let link: Retained<AnyObject> =
            unsafe { msg_send![self, displayLinkWithTarget: self, selector: sel!(step:)] };
        // SAFETY: 加进主线程 run loop 的 common 模式（拖动、菜单追踪期间也回调）。
        unsafe {
            let _: () = msg_send![&link, addToRunLoop: &*NSRunLoop::mainRunLoop(), forMode: NSRunLoopCommonModes];
        }
        *self.ivars().link.borrow_mut() = Some(link);
        Ok(())
    }

    /// 停显示帧回调、丢画布、从父视图摘下（display link 持有 target，必须先 invalidate 才能释放视图）。
    pub fn detach(&self) {
        if let Some(link) = self.ivars().link.borrow_mut().take() {
            // SAFETY: CADisplayLink 的 invalidate。
            unsafe {
                let _: () = msg_send![&link, invalidate];
            }
        }
        self.ivars().canvas.borrow_mut().take();
        self.ivars().sink.borrow_mut().take();
        self.removeFromSuperview();
    }

    /// 按网页报来的窗格矩形摆位置、重配画面尺寸；返回能放下的行列（调用方据此改 PTY 尺寸）。
    pub fn place(&self, rect: CssRect, zoom: f64) -> (u16, u16) {
        // SAFETY: superview 只读取父视图引用，主线程上调用。
        let Some(parent) = (unsafe { self.superview() }) else {
            return (1, 1);
        };
        let frame = view_frame(rect, parent.frame().size.height, parent.isFlipped(), zoom);
        self.setFrame(NSRect::new(
            NSPoint::new(frame.x, frame.y),
            NSSize::new(frame.width, frame.height),
        ));
        let scale = self
            .window()
            .map_or(2.0, |window| window.backingScaleFactor());
        let mut canvas = self.ivars().canvas.borrow_mut();
        let Some(canvas) = canvas.as_mut() else {
            return (1, 1);
        };
        canvas.resize(
            (frame.width * scale).round() as u32,
            (frame.height * scale).round() as u32,
            scale as f32,
        );
        let metrics = canvas.metrics();
        fit_grid(
            frame.width,
            frame.height,
            f64::from(metrics.cell_width),
            f64::from(metrics.cell_height),
        )
    }

    pub fn focus(&self) {
        if let Some(window) = self.window() {
            window.makeFirstResponder(Some(self));
        }
    }

    pub fn apply(&self, bytes: &[u8]) -> Result<u8, String> {
        let kind = match self.ivars().canvas.borrow_mut().as_mut() {
            Some(canvas) => canvas.apply(bytes)?,
            None => return Err("画布已释放".into()),
        };
        if self.ivars().pacing.get() == Pacing::Immediate {
            self.render();
        }
        Ok(kind)
    }

    pub fn stats(&self) -> Option<crate::canvas::Stats> {
        self.ivars()
            .canvas
            .borrow()
            .as_ref()
            .map(|canvas| canvas.stats)
    }

    fn render(&self) {
        let result = match self.ivars().canvas.borrow_mut().as_mut() {
            Some(canvas) => canvas.render(),
            None => return,
        };
        if let Err(error) = result {
            self.emit(ViewEvent::Error(error));
        }
    }

    fn emit(&self, event: ViewEvent) {
        if let Some(sink) = self.ivars().sink.borrow().as_ref() {
            sink(event);
        }
    }

    fn focus_changed(&self, focused: bool) {
        if let Some(canvas) = self.ivars().canvas.borrow_mut().as_mut() {
            canvas.set_focused(focused);
        }
        self.emit(ViewEvent::Focus(focused));
    }

    fn preedit_changed(&self) {
        let marked = self.ivars().marked.borrow().clone();
        if let Some(canvas) = self.ivars().canvas.borrow_mut().as_mut() {
            canvas.set_preedit(&marked);
        }
    }

    fn app_cursor(&self) -> bool {
        self.ivars()
            .canvas
            .borrow()
            .as_ref()
            .is_some_and(|canvas| canvas.grid().modes() & MODE_APP_CURSOR != 0)
    }

    fn send(&self, key: &Key, mods: Mods) {
        let bytes = encode(key, mods, self.app_cursor());
        if !bytes.is_empty() {
            self.emit(ViewEvent::Input(
                bytes,
                self.ivars().key_at.get(),
                self.ivars().handled_at.get(),
            ));
        }
    }

    fn handle_key(&self, event: &NSEvent) {
        self.ivars().handled_at.set(crate::canvas::uptime());
        self.ivars().key_at.set(event.timestamp());
        let flags = event.modifierFlags();
        let mods = Mods {
            ctrl: flags.contains(NSEventModifierFlags::Control),
            alt: flags.contains(NSEventModifierFlags::Option),
            shift: flags.contains(NSEventModifierFlags::Shift),
        };
        if flags.contains(NSEventModifierFlags::Command) {
            // ⌘ 组合交给菜单与上层响应链（复制、粘贴、关窗）。
            // SAFETY: 调用父类的 keyDown:。
            unsafe {
                let _: () = msg_send![super(self), keyDown: event];
            }
            return;
        }
        // Ctrl + 字符不经输入法：直接按 C0 编码（interpretKeyEvents 对它们多半不回调）。
        if mods.ctrl && self.ivars().marked.borrow().is_empty() {
            let text = event
                .charactersIgnoringModifiers()
                .map(|string| string.to_string())
                .unwrap_or_default();
            if !text.is_empty() {
                self.send(&Key::Text(text), mods);
                return;
            }
        }
        // 文字只带 Shift 语义（Option 合成的字符原样发送），命令键带上修饰。
        self.ivars().mods.set(Mods {
            ctrl: false,
            alt: false,
            shift: mods.shift,
        });
        self.ivars().handled.set(false);
        let events = NSArray::from_slice(&[event]);
        self.interpretKeyEvents(&events);
    }

    fn cursor_screen_rect(&self) -> NSRect {
        let canvas = self.ivars().canvas.borrow();
        let Some(canvas) = canvas.as_ref() else {
            return NSRect::ZERO;
        };
        let metrics = canvas.metrics();
        let cursor = canvas.grid().cursor();
        let local = NSRect::new(
            NSPoint::new(
                f64::from(cursor.x) * f64::from(metrics.cell_width),
                f64::from(cursor.y) * f64::from(metrics.cell_height),
            ),
            NSSize::new(
                f64::from(metrics.cell_width),
                f64::from(metrics.cell_height),
            ),
        );
        let in_window = self.convertRect_toView(local, None);
        self.window()
            .map_or(NSRect::ZERO, |window| window.convertRectToScreen(in_window))
    }
}

/// 把 Electron `getNativeWindowHandle()` 给的指针当成 NSView。
///
/// # Safety
/// `pointer` 必须是活着的 NSView（BrowserWindow 的内容视图）。
pub unsafe fn parent_view<'a>(pointer: *mut std::ffi::c_void) -> Option<&'a NSView> {
    // SAFETY: 调用方保证指针是 NSView。
    unsafe { pointer.cast::<NSView>().as_ref() }
}
