// ═══════════════════════════════════════════════════════════════
// 网页操控.js — 在已打开的 ComfyUI 页面内执行后端下发的 browser_command
// NodeCraft AI — 页面执行器（DOM 快照 / 点击 / 输入 / 等待 / 控制台捕获）
// ═══════════════════════════════════════════════════════════════

// 插件自身侧边栏与显式排除区域不进入快照，避免噪音与自我操作
const 排除选择器 = ".nca-sidebar-root, [data-nca-exclude]";
const 可点击选择器 = [
    "button", "a[href]", "[role='button']", "[role='tab']", "[role='menuitem']",
    "[role='option']", "[role='link']", "[role='checkbox']", "[role='switch']",
    "label", "summary",
].join(", ");
const 可输入选择器 = "input, textarea, select, [contenteditable='true']";
const 交互选择器 = 可点击选择器 + ", " + 可输入选择器;
const 弹窗选择器 = "[role='dialog'], [aria-modal='true'], .p-dialog, .p-confirm-dialog, .comfy-modal, .litegraph.dialog";

// ─── ref 表（快照元素 → 后续点击/输入） ──────────────────────
const _ref表 = new Map();
let _ref序号 = 0;

// ─── 控制台捕获（供 browser_console 与快照附带） ──────────────
const _控制台缓存 = [];
const _控制台上限 = 100;

function _格式化参数(参数列表) {
    return Array.from(参数列表).map((v) => {
        if (typeof v === "string") return v;
        try {
            if (v instanceof Error) return v.message;
            return JSON.stringify(v);
        } catch (_) {
            return String(v);
        }
    }).join(" ").slice(0, 300);
}

function _记录控制台(级别, 文本) {
    const 时间 = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    _控制台缓存.push({ 时间, 级别, 文本: String(文本 || "").slice(0, 500) });
    if (_控制台缓存.length > _控制台上限) _控制台缓存.shift();
}

export function 启动网页操控() {
    if (window.__ncaBrowserHooksInstalled) return;
    window.__ncaBrowserHooksInstalled = true;
    const 原error = console.error.bind(console);
    const 原warn = console.warn.bind(console);
    console.error = (...args) => { _记录控制台("error", _格式化参数(args)); 原error(...args); };
    console.warn = (...args) => { _记录控制台("warn", _格式化参数(args)); 原warn(...args); };
    window.addEventListener("error", (e) => {
        _记录控制台("error", `${e.message || "未知错误"} (${e.filename || ""}:${e.lineno || 0})`);
    });
    window.addEventListener("unhandledrejection", (e) => {
        _记录控制台("error", `未处理的 Promise 拒绝: ${_格式化参数([e.reason])}`);
    });
}

// ─── 元素工具 ────────────────────────────────────────────────

function _在排除区(el) {
    try { return !!el.closest(排除选择器); } catch (_) { return false; }
}

function _可见(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
}

function _取文本(el) {
    const 标签 = el.tagName.toLowerCase();
    const 原 = el.getAttribute("aria-label")
        || el.getAttribute("title")
        || ((标签 === "input" || 标签 === "textarea") ? el.getAttribute("placeholder") : "")
        || ((标签 === "input" || 标签 === "textarea" || 标签 === "select") ? "" : el.innerText)
        || "";
    return String(原).replace(/\s+/g, " ").trim().slice(0, 40);
}

function _元素简述(el) {
    const 标签 = el.tagName.toLowerCase();
    const 类型 = el.getAttribute("type");
    let 文本 = _取文本(el);
    if ((标签 === "input" || 标签 === "textarea" || 标签 === "select") && el.value) {
        const 值 = String(el.value).replace(/\s+/g, " ").trim().slice(0, 30);
        if (值 && !文本.includes(值)) 文本 = `${文本} value="${值}"`.trim();
    }
    const 后缀 = [
        el.disabled ? "disabled" : "",
        el.checked ? "checked" : "",
        el.getAttribute("aria-checked") === "true" ? "aria-checked=true" : "",
    ].filter(Boolean).join(" ");
    return `<${标签}${类型 ? " type=" + 类型 : ""}>${文本 ? ` "${文本}"` : ""}${后缀 ? ` (${后缀})` : ""}`;
}

function _在视口内(el) {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
}

function _在弹窗内(el) {
    try { return !!el.closest(弹窗选择器); } catch (_) { return false; }
}

function _弹窗列表() {
    return Array.from(document.querySelectorAll(弹窗选择器))
        .filter((el) => !_在排除区(el) && _可见(el))
        .map((el) => {
            const 标题节点 = el.querySelector("h1, h2, h3, .p-dialog-title, [class*='title']");
            const 标题 = (标题节点?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 30);
            return 标题 || "（无标题弹窗）";
        });
}

let _appPromise = null;
async function _获取App() {
    if (window.app) return window.app;
    if (!_appPromise) _appPromise = import("/scripts/app.js").then((m) => m.app).catch(() => null);
    return await _appPromise;
}

async function _画布概况() {
    try {
        const app = await _获取App();
        const graph = app?.graph;
        if (!graph) return "";
        const 节点数 = Array.isArray(graph._nodes) ? graph._nodes.length : 0;
        const 连线数 = graph.links ? Object.keys(graph.links).length : 0;
        const 选中 = Array.isArray(graph._nodes)
            ? graph._nodes.filter((n) => n?.is_selected || n?.selected).length : 0;
        return `节点画布: ${节点数} 个节点 / ${连线数} 条连线 / 选中 ${选中} 个`;
    } catch (_) {
        return "";
    }
}

// ─── 动作实现 ────────────────────────────────────────────────

async function _快照(args = {}) {
    const 上限 = Math.min(Math.max(parseInt(args.max_elements, 10) || 80, 1), 200);

    // 清空旧 ref，避免上一次快照的引用误导模型
    for (const el of _ref表.values()) {
        try { el.removeAttribute("data-nca-ref"); } catch (_) {}
    }
    _ref表.clear();
    _ref序号 = 0;

    const 候选 = [];
    for (const el of document.querySelectorAll(交互选择器)) {
        if (_在排除区(el) || !_可见(el)) continue;
        候选.push(el);
    }
    // 优先级：弹窗内 > 视口内 > 其余（稳定排序保留 DOM 顺序）
    const 权重 = (el) => (_在弹窗内(el) ? 0 : 2) + (_在视口内(el) ? 0 : 1);
    候选.sort((a, b) => 权重(a) - 权重(b));

    const 行 = [];
    for (const el of 候选) {
        if (行.length >= 上限) break;
        const ref = `e${++_ref序号}`;
        _ref表.set(ref, el);
        el.setAttribute("data-nca-ref", ref);
        行.push(`[${ref}] ${_元素简述(el)}`);
    }

    const 弹窗 = _弹窗列表();
    const 画布 = await _画布概况();
    const 片段 = [
        `页面: ${document.title || "(无标题)"}`,
        `URL: ${location.href}`,
        `可见弹窗(${弹窗.length}): ${弹窗.length ? 弹窗.join(" / ") : "无"}`,
    ];
    if (画布) 片段.push(画布);
    片段.push(`可交互元素(${行.length}/${候选.length}):`);
    片段.push(行.length ? 行.join("\n") : "（无）");
    const 最近错误 = _控制台缓存.filter((x) => x.级别 === "error").slice(-5);
    if (最近错误.length) {
        片段.push(`最近控制台错误(${最近错误.length} 条):`);
        片段.push(最近错误.map((x) => `- [${x.时间}] ${x.文本}`).join("\n"));
    }
    return { ok: true, data: 片段.join("\n") };
}

function _按文本查找(text, 选择器) {
    const 目标 = String(text).replace(/\s+/g, " ").trim().toLowerCase();
    if (!目标) return null;
    const 候选 = Array.from(document.querySelectorAll(选择器))
        .filter((el) => !_在排除区(el) && _可见(el));
    const 精确 = 候选.find((el) => _取文本(el).toLowerCase() === 目标);
    if (精确) return 精确;
    return 候选.find((el) => _取文本(el).toLowerCase().includes(目标)) || null;
}

function _解析目标(args = {}, 文本选择器 = 可点击选择器) {
    if (args.ref) {
        const key = String(args.ref).trim().replace(/^\[|\]$/g, "");
        const el = _ref表.get(key);
        if (!el || !el.isConnected) {
            return { el: null, error: `ref ${key} 已失效（页面可能已变化），请重新调用 browser_snapshot 获取最新 ref` };
        }
        return { el };
    }
    if (args.selector) {
        let el = null;
        try { el = document.querySelector(args.selector); } catch (_) {
            return { el: null, error: `CSS 选择器无效: ${args.selector}` };
        }
        if (!el) return { el: null, error: `未找到匹配选择器的元素: ${args.selector}` };
        return { el };
    }
    if (args.text) {
        const el = _按文本查找(args.text, 文本选择器);
        if (!el) return { el: null, error: `未找到文字匹配的元素: ${args.text}` };
        return { el };
    }
    return { el: null, error: "需要提供 ref、selector 或 text 之一" };
}

async function _点击(args = {}) {
    const { el, error } = _解析目标(args);
    if (!el) return { ok: false, error };
    if (!_可见(el)) return { ok: false, error: `目标元素当前不可见: ${_元素简述(el)}` };
    el.scrollIntoView({ block: "center", inline: "center" });
    const 简述 = _元素简述(el);
    if (args.double) {
        const r = el.getBoundingClientRect();
        const 事件参数 = {
            bubbles: true, cancelable: true, view: window,
            clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
        };
        el.dispatchEvent(new MouseEvent("mousedown", 事件参数));
        el.dispatchEvent(new MouseEvent("mouseup", 事件参数));
        el.dispatchEvent(new MouseEvent("click", 事件参数));
        el.dispatchEvent(new MouseEvent("mousedown", 事件参数));
        el.dispatchEvent(new MouseEvent("mouseup", 事件参数));
        el.dispatchEvent(new MouseEvent("click", 事件参数));
        el.dispatchEvent(new MouseEvent("dblclick", 事件参数));
    } else {
        el.click();
    }
    return { ok: true, data: `✅ 已点击: ${简述}` };
}

async function _输入(args = {}) {
    if (args.value === undefined || args.value === null) return { ok: false, error: "缺少必需参数 value" };
    const { el, error } = _解析目标(args, 可输入选择器);
    if (!el) return { ok: false, error };
    const 值 = String(args.value);
    el.focus();
    if (el instanceof HTMLSelectElement) {
        el.value = 值;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        // 走原生 setter，Vue 等框架受控输入框才会感知值变化
        const 原型 = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(原型, "value")?.set;
        if (setter) setter.call(el, 值); else el.value = 值;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (el.isContentEditable) {
        el.textContent = 值;
        el.dispatchEvent(new InputEvent("input", { bubbles: true }));
    } else {
        return { ok: false, error: `目标元素不是可输入控件: ${_元素简述(el)}` };
    }
    if (args.submit) {
        const 键参 = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
        el.dispatchEvent(new KeyboardEvent("keydown", 键参));
        el.dispatchEvent(new KeyboardEvent("keypress", 键参));
        el.dispatchEvent(new KeyboardEvent("keyup", 键参));
    }
    return { ok: true, data: `✅ 已输入到 ${_元素简述(el)}` };
}

async function _等待(args = {}) {
    if (!args.selector && !args.text) return { ok: false, error: "需要提供 selector 或 text 之一" };
    const 秒 = Math.min(Math.max(parseFloat(args.timeout) || 5, 0.1), 30);
    const 截止 = Date.now() + 秒 * 1000;
    const 检测 = () => {
        if (args.selector) {
            try { return !!document.querySelector(args.selector); } catch (_) { return false; }
        }
        return document.body.innerText.includes(String(args.text));
    };
    while (Date.now() < 截止) {
        const 存在 = 检测();
        if (args.gone ? !存在 : 存在) {
            return { ok: true, data: args.gone ? "✅ 目标已消失" : "✅ 目标已出现" };
        }
        await new Promise((r) => setTimeout(r, 150));
    }
    return { ok: false, error: `等待超时（${秒}s）：${args.selector || args.text}` };
}

function _控制台(args = {}) {
    const 上限 = Math.min(Math.max(parseInt(args.limit, 10) || 20, 1), 50);
    if (!_控制台缓存.length) return { ok: true, data: "控制台暂无报错/警告记录" };
    const 列表 = _控制台缓存.slice(-上限).map((x) => `[${x.时间}] ${x.级别}: ${x.文本}`);
    return { ok: true, data: `最近控制台记录（${列表.length}/${_控制台缓存.length} 条）:\n${列表.join("\n")}` };
}

async function _执行脚本(args = {}) {
    const code = String(args.code || "").trim();
    if (!code) return { ok: false, error: "缺少 code 参数" };
    // 页面上下文直接执行（与 DevTools 控制台等价），仅在设置开启后由后端下发
    let 结果 = (0, eval)(code);
    if (结果 && typeof 结果.then === "function") 结果 = await 结果;
    let 文本;
    try { 文本 = typeof 结果 === "string" ? 结果 : JSON.stringify(结果); } catch (_) { 文本 = String(结果); }
    if (文本 === undefined) 文本 = "undefined";
    if (文本.length > 12000) 文本 = `${文本.slice(0, 12000)}\n...[脚本结果已截断]`;
    return { ok: true, data: 文本 };
}

async function _截图() {
    const app = await _获取App();
    const canvas = app?.canvas?.canvas;
    if (!canvas) return { ok: false, error: "未获取到节点画布（app.canvas.canvas 不可用）" };
    const 比例 = Math.min(1, 1024 / Math.max(canvas.width, 1));
    const 临时 = document.createElement("canvas");
    临时.width = Math.max(1, Math.round(canvas.width * 比例));
    临时.height = Math.max(1, Math.round(canvas.height * 比例));
    const ctx = 临时.getContext("2d");
    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(0, 0, 临时.width, 临时.height);
    ctx.drawImage(canvas, 0, 0, 临时.width, 临时.height);
    return { ok: true, data: { data_url: 临时.toDataURL("image/jpeg", 0.7) } };
}

// ─── ComfyUI 工作流（app.graph API，不模拟鼠标） ──────────────

function _节点简述(node) {
    const 控件 = (node.widgets || []).map((w) => {
        let v = w.value;
        if (typeof v === "string") v = v.replace(/\s*\n\s*/g, "⏎");
        if (typeof v === "string") v = v.length > 30 ? `${v.slice(0, 30)}…` : v;
        else if (v && typeof v === "object") v = "[object]";
        return `${w.name}=${v}`;
    }).join(", ");
    const 位置 = node.pos ? `(${Math.round(node.pos[0])},${Math.round(node.pos[1])})` : "";
    const 标题 = node.title && node.title !== node.type ? ` "${node.title}"` : "";
    return `#${node.id} ${node.type}${标题}${位置 ? " " + 位置 : ""}${控件 ? " | " + 控件 : ""}`;
}

async function _工作流(args = {}) {
    const app = await _获取App();
    const graph = app?.graph;
    if (!graph) return { ok: false, error: "未获取到 ComfyUI 工作流（app.graph 不可用）" };
    const action = String(args.action || "read").toLowerCase();
    const 节点 = Array.isArray(graph._nodes) ? graph._nodes : [];
    const 查节点 = (id) => 节点.find((x) => String(x.id) === String(id));

    if (action === "read") {
        if (args.node_id !== undefined && args.node_id !== null && args.node_id !== "") {
            const n = 查节点(args.node_id);
            if (!n) return { ok: false, error: `未找到节点 #${args.node_id}` };
            return { ok: true, data: _节点简述(n) };
        }
        const 连线数 = graph.links ? Object.keys(graph.links).length : 0;
        const 行 = 节点.map(_节点简述);
        return {
            ok: true,
            data: `当前工作流: ${节点.length} 个节点 / ${连线数} 条连线\n` + (行.length ? 行.join("\n") : "（空工作流）"),
        };
    }

    if (action === "add_node") {
        const 类型 = String(args.node_type || "").trim();
        if (!类型) return { ok: false, error: "add_node 需要 node_type 参数" };
        const LG = window.LiteGraph;
        if (!LG || typeof LG.createNode !== "function") return { ok: false, error: "LiteGraph 不可用，无法创建节点" };
        const node = LG.createNode(类型);
        if (!node) return { ok: false, error: `未找到节点类型: ${类型}` };
        if (Array.isArray(args.pos)) node.pos = [Number(args.pos[0]) || 0, Number(args.pos[1]) || 0];
        graph.add(node);
        app.canvas?.setDirty?.(true, true);
        return { ok: true, data: `✅ 已添加节点 ${_节点简述(node)}` };
    }

    if (action === "set_widget") {
        const node = 查节点(args.node_id);
        if (!node) return { ok: false, error: `未找到节点 #${args.node_id}` };
        const w = (node.widgets || []).find((x) => x.name === args.widget);
        if (!w) return { ok: false, error: `节点 #${node.id} 没有控件 ${args.widget}` };
        let 值 = args.value;
        if (typeof w.value === "number") {
            const 数 = Number(值);
            if (!Number.isFinite(数)) return { ok: false, error: `控件 ${w.name} 需要数字，收到: ${值}` };
            值 = 数;
        } else if (typeof w.value === "boolean") {
            值 = 值 === true || 值 === "true" || 值 === "1" || 值 === 1;
        }
        w.value = 值;
        if (typeof w.callback === "function") { try { w.callback(值); } catch (_) {} }
        node.setDirtyCanvas?.(true, true);
        return { ok: true, data: `✅ 已将节点 #${node.id} 的 ${w.name} 设为 ${String(值).slice(0, 60)}` };
    }

    if (action === "connect") {
        const 源 = 查节点(args.from_node);
        const 目标 = 查节点(args.to_node);
        if (!源 || !目标) return { ok: false, error: "from_node / to_node 不存在" };
        const 成功 = 源.connect(Number(args.from_slot) || 0, 目标, Number(args.to_slot) || 0);
        if (!成功) return { ok: false, error: "连接失败（检查槽位编号与类型）" };
        return {
            ok: true,
            data: `✅ 已连接 #${源.id}[${Number(args.from_slot) || 0}] → #${目标.id}[${Number(args.to_slot) || 0}]`,
        };
    }

    if (action === "select") {
        const ids = Array.isArray(args.node_ids) ? args.node_ids.map(String) : [];
        const 选中 = 节点.filter((n) => ids.includes(String(n.id)));
        if (app.canvas?.selectItems) app.canvas.selectItems(选中, false);
        else 选中.forEach((n) => { n.is_selected = true; });
        return { ok: true, data: `✅ 已选中 ${选中.length} 个节点` };
    }

    if (action === "queue_prompt") {
        if (typeof app.queuePrompt !== "function") return { ok: false, error: "app.queuePrompt 不可用" };
        await app.queuePrompt(0, 1);
        return { ok: true, data: "✅ 已提交执行队列（queuePrompt）" };
    }

    if (action === "fit_view") {
        if (typeof app.canvas?.fitViewToSelectionAnimated === "function") {
            app.canvas.fitViewToSelectionAnimated();
        } else if (app.canvas?.ds) {
            app.canvas.ds.offset = [0, 0];
            app.canvas.ds.scale = 1;
            app.canvas.setDirty?.(true, true);
        }
        return { ok: true, data: "✅ 画布视图已适配" };
    }

    return { ok: false, error: `未知工作流动作: ${action}` };
}

const _动作表 = {
    snapshot: _快照,
    click: _点击,
    type: _输入,
    wait: _等待,
    console: _控制台,
    eval: _执行脚本,
    screenshot: _截图,
    graph: _工作流,
};

export async function 执行页面命令(action, args = {}) {
    const 处理 = _动作表[action];
    if (!处理) return { ok: false, error: `未知页面动作: ${action}` };
    try {
        return await 处理(args || {});
    } catch (e) {
        return { ok: false, error: `页面执行异常: ${e && e.message ? e.message : e}` };
    }
}
