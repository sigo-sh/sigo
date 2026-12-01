//! 选区手势与回看搜索的 Node 绑定（SIGO-192）：渲染端经端口发来，Host 用 libghostty-vt 算（与 Ghostty 一致），
//! 结果按历史序号回给渲染端。端口上已按 `src/contract.ts` 校验；这里仍当外部输入，不认识的动作给 None。

use napi_derive::napi;
use sigo_ghostty_vt::GestureAction;

use crate::differ::{SelectInput, SelectOutcome, SeqPoint, SeqSearch, SeqSelection};
use crate::{Observation, ScreenDiffer, core, sequence};

/// 一次选区手势：`action` = press | drag | release；`row` 是指针下那一行的历史序号、`col` 是列；
/// `x` / `y` 是视口里按格算的位置（带格内小数，拖动的半格判断用）；`rows` 是视口行数；`time` 是单调毫秒
/// （连击判断用，省略时只认单击）；`rectangle` 拖成矩形；`output` 三击选命令输出。
#[napi(object)]
pub struct SelectEvent {
    pub action: String,
    pub row: f64,
    pub col: u32,
    pub x: f64,
    pub y: f64,
    pub rows: u32,
    pub time: Option<f64>,
    pub rectangle: Option<bool>,
    pub output: Option<bool>,
}

#[napi(object)]
pub struct HostPoint {
    pub row: f64,
    pub col: u32,
}

/// 一段选区（两端都含，起点在前；矩形时是左上与右下）。
#[napi(object)]
pub struct HostSelection {
    pub start: HostPoint,
    pub end: HostPoint,
    pub rectangle: bool,
}

/// 手势结果：此刻的选区、连击数；松开时带复制文字。
#[napi(object)]
pub struct SelectResult {
    pub selection: Option<HostSelection>,
    pub clicks: u32,
    pub text: Option<String>,
}

/// 搜索结果：总数与一页匹配（最新在前）。
#[napi(object)]
pub struct SearchMatches {
    pub total: u32,
    pub matches: Vec<HostSelection>,
    pub revision: Option<u32>,
    pub pending: Option<bool>,
}

/// 每页最多返回的匹配数，让端口上一条消息的大小有界。
pub const MAX_SEARCH_MATCHES: usize = 1000;

fn input(event: &SelectEvent) -> Option<SelectInput> {
    let action = match event.action.as_str() {
        "press" => GestureAction::Press,
        "drag" => GestureAction::Drag,
        "release" => GestureAction::Release,
        _ => return None,
    };
    let finite = |value: f64| if value.is_finite() { value } else { 0.0 };
    Some(SelectInput {
        action,
        at: SeqPoint {
            row: sequence(event.row),
            col: u16::try_from(event.col).unwrap_or(u16::MAX),
        },
        x: finite(event.x).max(0.0),
        y: finite(event.y).max(0.0),
        rows: u16::try_from(event.rows).unwrap_or(u16::MAX),
        time_ms: event.time,
        rectangle: event.rectangle.unwrap_or(false),
        output: event.output.unwrap_or(false),
    })
}

fn selection(value: SeqSelection) -> HostSelection {
    let point = |at: SeqPoint| HostPoint {
        row: at.row as f64,
        col: u32::from(at.col),
    };
    HostSelection {
        start: point(value.start),
        end: point(value.end),
        rectangle: value.rectangle,
    }
}

fn outcome(value: Option<SelectOutcome>) -> SelectResult {
    match value {
        Some(value) => SelectResult {
            selection: value.selection.map(selection),
            clicks: u32::from(value.clicks),
            text: value.text,
        },
        None => SelectResult {
            selection: None,
            clicks: 0,
            text: None,
        },
    }
}

fn matches(value: SeqSearch, revision: Option<u32>) -> SearchMatches {
    SearchMatches {
        total: u32::try_from(value.total).unwrap_or(u32::MAX),
        matches: value.matches.into_iter().map(selection).collect(),
        revision,
        pending: None,
    }
}

#[napi]
impl ScreenDiffer {
    /// 应用一次选区手势（SIGO-192）。
    #[napi]
    pub fn select(&mut self, event: SelectEvent) -> SelectResult {
        outcome(input(&event).map(|input| self.inner.select(&input)))
    }

    /// 回看搜索（SIGO-192）：空串结束搜索。
    #[napi]
    pub fn search(
        &mut self,
        needle: String,
        case_sensitive: Option<bool>,
    ) -> Option<SearchMatches> {
        self.inner
            .search(&needle, case_sensitive.unwrap_or(false), MAX_SEARCH_MATCHES)
            .map(|value| matches(value, None))
    }

    #[napi]
    pub fn search_page(
        &mut self,
        needle: String,
        case_sensitive: bool,
        start: u32,
    ) -> Option<SearchMatches> {
        let revision = self.inner.search_revision();
        self.inner
            .search_page(&needle, case_sensitive, start as usize, MAX_SEARCH_MATCHES)
            .map(|value| matches(value, Some(revision)))
    }
}

#[napi]
impl Observation {
    /// 应用一次选区手势（SIGO-192）；还不知道终端状态时没有选区。
    #[napi]
    pub fn select(&self, event: SelectEvent) -> SelectResult {
        outcome(input(&event).and_then(|input| core::lock(&self.session).select(&input)))
    }

    /// 回看搜索（SIGO-192）：空串结束搜索。
    #[napi]
    pub fn search(&self, needle: String, case_sensitive: Option<bool>) -> Option<SearchMatches> {
        core::lock(&self.session)
            .search(&needle, case_sensitive.unwrap_or(false), MAX_SEARCH_MATCHES)
            .map(|value| matches(value, None))
    }

    #[napi]
    pub fn search_page(
        &self,
        needle: String,
        case_sensitive: bool,
        start: u32,
    ) -> Option<SearchMatches> {
        core::lock(&self.session)
            .search_page(&needle, case_sensitive, start as usize, MAX_SEARCH_MATCHES)
            .map(|page| match page {
                crate::session::SearchPage::Ready(revision, value) => {
                    matches(value, Some(revision))
                }
                crate::session::SearchPage::Pending => SearchMatches {
                    total: 0,
                    matches: Vec::new(),
                    revision: None,
                    pending: Some(true),
                },
            })
    }
}
