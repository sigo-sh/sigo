// 流水线状态的纯函数：合并 tracker 规划与本地状态、按线放行、解析 set、渲染表格。
// 不读写文件、不调用 tracker；CLI 在 state.mjs。
import { buildPlan } from "./plan.mjs";

/** 本地状态：编排者推进；`done` / `review` / `skip` 视为已放行。 */
export const STATUSES = ["pending", "running", "done", "review", "skip", "blocked"];
export const MODELS = ["sonnet", "opus"];
/** 非 claude 执行器：`opencode:<provider>/<model>`，例如 `opencode:opencode-go/deepseek-v4.1-flash`。 */
const RUNNER_MODEL = /^opencode:[\w.-]+\/[\w.-]+$/;
const RELEASED = new Set(["done", "review", "skip"]);
const SETTABLE = new Set(["status", "line", "model", "session", "commit", "note"]);

/** 列出标题引用了父票和子票之外票号的提交，供人工说明归属。 */
export function crossTicketCommits(log, state) {
  const own = new Set([state.parent, ...state.tickets.map((ticket) => ticket.id)]);
  return log.split("\n").filter((line) => {
    const ids = line.match(/\bSIGO-\d+\b/g) ?? [];
    return ids.some((id) => !own.has(id));
  });
}

/**
 * 用最新的 tracker 规划刷新状态：新票追加为 pending，已有票保留编排者写入的字段，
 * 只更新 stage、tracker 状态和判定。tracker 已 done / cancelled 的票直接记为 done。
 * 本地记为 skip 的票不再挡后续阶段，所以 `set … status=skip` 后要重跑一次 plan。
 */
export function reconcile(previous, children, { parent, base, resolved = [] }) {
  const skipped = (previous?.tickets ?? [])
    .filter((ticket) => ticket.status === "skip")
    .map((ticket) => ticket.id);
  const plan = buildPlan(children, { resolved, skipped });
  const known = new Map((previous?.tickets ?? []).map((ticket) => [ticket.id, ticket]));
  // 已有票复制一份再改，不改动传入的旧状态。
  const tickets = plan.rows.map((row) => {
    const prior = known.get(row.identifier);
    const ticket = prior
      ? structuredClone(prior)
      : {
          id: row.identifier,
          status: "pending",
          line: "main",
          model: "opus",
          session: "",
          commit: "",
          note: "",
        };
    ticket.stage = row.stage;
    ticket.tracker = row.status;
    ticket.verdict = row.verdict;
    ticket.plan = row.notes;
    if (row.verdict === "done" && !RELEASED.has(ticket.status)) ticket.status = "done";
    return ticket;
  });
  return {
    parent,
    base: previous?.base ?? base,
    resolved: [...new Set([...(previous?.resolved ?? []), ...resolved])],
    tickets,
  };
}

function released(ticket) {
  return RELEASED.has(ticket.status);
}

/**
 * 某张票的前置是否已被编排者放行：同一条线上排在它前面的票、以及所有更早 stage 的票，
 * 本地状态都是 done / review / skip。只看本地状态，排队中的子会话可以低成本轮询。
 */
export function isReleased(state, id) {
  const index = state.tickets.findIndex((ticket) => ticket.id === id);
  if (index === -1) throw new Error(`状态文件里没有 ${id}`);
  const target = state.tickets[index];
  return state.tickets.slice(0, index).every((ticket) => {
    if (released(ticket)) return true;
    const earlierStage =
      ticket.stage != null && (target.stage == null || ticket.stage < target.stage);
    return ticket.line !== target.line && !earlierStage;
  });
}

/** 每条线上下一张可以开工的票；tracker 判定必须是 ready，且前置已放行。 */
export function pickNext(state) {
  const lines = [...new Set(state.tickets.map((ticket) => ticket.line))];
  const picks = [];
  const waiting = [];
  for (const line of lines) {
    const ticket = state.tickets.find((item) => item.line === line && !released(item));
    if (!ticket) continue;
    if (ticket.status === "running") {
      waiting.push(`${ticket.id} 进行中`);
    } else if (ticket.status === "blocked" || ticket.verdict === "blocked") {
      waiting.push(`${ticket.id} 阻塞：${ticket.note || ticket.plan || "见票面"}`);
    } else if (ticket.verdict === "triage") {
      waiting.push(`${ticket.id} 缺分诊`);
    } else if (!isReleased(state, ticket.id) || ticket.verdict !== "ready") {
      waiting.push(`${ticket.id} 等待：${ticket.plan || "前置未放行"}`);
    } else {
      picks.push(ticket);
    }
  }
  const finished = state.tickets.every(released);
  return { picks, waiting, finished };
}

/** 解析 `key=value` 并写入一张票；未知字段或非法值抛错。 */
export function applySet(state, id, pairs) {
  const ticket = state.tickets.find((item) => item.id === id);
  if (!ticket) throw new Error(`状态文件里没有 ${id}`);
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq <= 0) throw new Error(`参数不是 key=value：${pair}`);
    const key = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    if (!SETTABLE.has(key)) throw new Error(`不能设置 ${key}；可设：${[...SETTABLE].join("、")}`);
    if (key === "status" && !STATUSES.includes(value)) {
      throw new Error(`status 只能是 ${STATUSES.join(" / ")}`);
    }
    if (key === "model" && !MODELS.includes(value) && !RUNNER_MODEL.test(value)) {
      throw new Error(`model 只能是 ${MODELS.join(" / ")} 或 opencode:<provider>/<model>`);
    }
    if (key === "line" && !/^[a-z0-9-]+$/.test(value))
      throw new Error("line 只能用小写字母、数字、-");
    ticket[key] = value;
  }
  return state;
}

/** 状态表：表头三行（父票、base、状态文件），之后每票一行。 */
export function renderTable(state, file) {
  const lines = [`父票 ${state.parent}`, `base ${state.base}`, `状态 ${file}`, ""];
  lines.push("序号  阶段  票         线      模型    本地      tracker      判定     说明");
  state.tickets.forEach((ticket, index) => {
    const stage = ticket.stage == null ? "-" : `s${ticket.stage}`;
    const note = [
      ticket.commit && `提交 ${ticket.commit}`,
      ticket.session && `会话 ${ticket.session}`,
    ]
      .concat(ticket.note || ticket.plan || [])
      .filter(Boolean)
      .join("；");
    lines.push(
      [
        String(index + 1).padStart(2),
        stage.padEnd(4),
        ticket.id.padEnd(9),
        ticket.line.padEnd(6),
        ticket.model.padEnd(6),
        ticket.status.padEnd(8),
        String(ticket.tracker).padEnd(11),
        String(ticket.verdict).padEnd(7),
        note || "-",
      ].join("  "),
    );
  });
  return `${lines.join("\n")}\n`;
}
