/**
 * @module 工具函数
 * @description NodeCraft AI 前端公共工具库
 *
 * 提供全局常量、DOM 工厂、事件清理注册表、防抖、Markdown 渲染、
 * Toast 通知、快捷键管理、图片压缩等基础能力。
 *
 * 模块区域划分：
 * - 常量与配置：存储键、颜色、工具名映射
 * - 主题切换：深色/浅色模式管理
 * - DOM 工具：元素创建、HTML 转义
 * - 事件清理注册表：防止侧边栏重建时事件泄漏
 * - 防抖与定时器：延迟执行与生命周期管理
 * - Markdown 渲染：marked.js 高性能渲染 + 正则降级
 * - XSS 消毒：DOMPurify + 本地白名单降级
 * - Toast 通知：多类型堆叠通知
 * - 快捷键：全局组合键注册与分发
 * - 图片与附件：压缩、缩略图、视觉能力检测
 */

// ═══════════════════════════════════════════════════════════════
// 工具函数.js — 公共工具、常量定义、事件清理注册表
// NodeCraft AI — Luxury Terminal / Neo-Noir Hacker
// ═══════════════════════════════════════════════════════════════

import { t } from "./i18n.js";

// ─── 常量定义 ─────────────────────────────────────────────────
const NCA_COLORS = {
    accent: '#00ffc8',
    blue: '#00d4ff',
    purple: '#8b5cf6',
    bg: '#0a0a0f',
    error: '#ff5050',
};

export const NCA_STORAGE_KEYS = {
    plugin: 'NodeCraftAI_selectedPlugin',            // 开发(develop)界面，沿用历史键名保证兼容
    pluginOptimize: 'NodeCraftAI_selectedPlugin_optimize',   // 优化(optimize)界面独立键
    pluginVisualize: 'NodeCraftAI_selectedPlugin_visualize', // 可视化(visualize)界面独立键
    session: 'NodeCraftAI_sessions',
    activeTab: 'NodeCraftAI_activeTab',
    theme: 'NodeCraftAI_theme',
};

// 按界面作用域映射到对应的插件文件夹存储键。
// 三个主要工作界面（develop/optimize/visualize）各自使用独立键，互不干扰。
// develop 与历史行为保持一致沿用 plugin 键；未知 scope 一律回退到 develop。
export function 插件存储键(scope) {
    if (scope === 'optimize') return NCA_STORAGE_KEYS.pluginOptimize;
    if (scope === 'visualize') return NCA_STORAGE_KEYS.pluginVisualize;
    return NCA_STORAGE_KEYS.plugin;
}

// ─── 工具名中文映射（仅用于前端显示，后端工具名保持英文）────────
export const 工具名映射 = {
    "read_plugin_file": "读取文件",
    "search_plugin_file": "搜索文件",
    "write_plugin_file": "写入文件",
    "edit_file": "编辑文件",
    "batch_edit": "批量编辑",
    "list_plugin_files": "列出文件",
    "grep_plugin_files": "跨文件搜索",
    "find_plugin_files": "查找文件",
    "rename_plugin_file": "重命名文件",
    "delete_plugin_file": "删除文件",
    "check_python_syntax": "Python 语法检查",
    "execute_command": "执行命令",
    "update_readme": "更新README",
    "update_plan": "更新任务计划",
    "analyze_profiling": "性能分析",
    "project_check": "项目体检",
    "read_runtime_log": "读取运行日志",
    "browser_snapshot": "读取页面快照",
    "browser_click": "点击页面元素",
    "browser_type": "页面输入",
    "browser_wait": "等待页面变化",
    "browser_console": "读取页面控制台",
    "browser_eval": "执行页面脚本",
    "browser_screenshot": "节点画布截图",
    "comfyui_graph": "读写工作流",
};

// 将英文工具名转为界面语言显示名（i18n 词典 tool.* 键）；未收录时原样返回
export function 工具名显示(工具名) {
    return 工具名映射[工具名] ? t('tool.' + 工具名) : 工具名;
}

// ─── 主题切换（深色/浅色）──────────────────────────────
// 默认 dark（保持现有用户体验）；light 仅多一个可选项。
// 主题类施加在本插件自有根 .nca-sidebar-root 上，避免污染 ComfyUI 共享侧边栏容器。
// CSS 变量沿 DOM 继承覆盖 :root 默认值，无需重新加载。
export function 获取主题() {
    const v = localStorage.getItem(NCA_STORAGE_KEYS.theme);
    return v === 'light' ? 'light' : 'dark';
}

export function 应用主题(target, theme) {
    const t = theme === 'light' ? 'light' : 'dark';
    if (!target) return t;
    // 找到本插件的实际根容器（.nca-sidebar-root），而非 ComfyUI 共享容器
    const root = (target.classList && target.classList.contains('nca-sidebar-root'))
        ? target
        : ((target.querySelector && target.querySelector('.nca-sidebar-root')) || target);
    root.classList.remove('nca-theme-dark', 'nca-theme-light');
    root.classList.add(`nca-theme-${t}`);
    return t;
}

export function 切换主题(container) {
    const next = 获取主题() === 'light' ? 'dark' : 'light';
    应用主题(container, next);
    localStorage.setItem(NCA_STORAGE_KEYS.theme, next);
    return next;
}

export const NCA_API_BASE = '/ai-coder';

// SVG 图标 — 菱形品牌标志
export const LOGO_SVG = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 2L22 12L12 22L2 12Z"/></svg>`;

// ============================================================
// 区域：事件清理注册表
// ────────────────────────────────────────────────────────────
// 侧边栏面板在每次重建时会重新绑定事件，若不清理旧的监听器将导致
// 内存泄漏和重复触发。本注册表统一记录所有通过 registerCleanup()
// 注册的事件监听，并在面板销毁时一键移除（cleanupAllEvents()）。
// 使用流程：
//   const key = registerCleanup(btn, 'click', handler);
//   // ... 面板销毁时 ...
//   cleanupAllEvents(); // 或 removeCleanup(key) 单独移除
// ============================================================
const _eventCleanups = new Map();

/**
 * 注册事件监听并记录到清理注册表
 * @param {HTMLElement} element - 目标 DOM 元素
 * @param {string} event - 事件名称（如 'click'、'input'）
 * @param {Function} handler - 事件处理函数
 * @param {string|null} [key=null] - 可选唯一标识符，用于后续 removeCleanup
 * @returns {string} 注册键，可传给 removeCleanup() 单独移除
 */
export function registerCleanup(element, event, handler, key = null) {
    if (window.__NCA_DEBUG__) {
        console.debug(`[NCA-Event] 注册: ${event} on`, element, key ? `(key: ${key})` : '');
    }
    element.addEventListener(event, handler);
    const k = key || `${event}_${_eventCleanups.size}_${Date.now()}`;
    _eventCleanups.set(k, { element, event, handler });
    return k;
}

export function cleanupAllEvents() {
    if (window.__NCA_DEBUG__) {
        console.debug(`[NCA-Event] 清理全部: ${_eventCleanups.size} 个监听`);
    }
    _eventCleanups.forEach(({ element, event, handler }) => {
        element.removeEventListener(event, handler);
    });
    _eventCleanups.clear();
}

// ============================================================
// 区域：弹窗关闭与焦点管理
// ============================================================
// 弹窗按打开顺序入栈；Esc 关闭最上层（由会话视图管理器注册全局 keydown 监听）
const _弹窗栈 = [];
const _弹窗焦点恢复 = new WeakMap();

/**
 * 注册弹窗关闭函数（挂到 overlay._nca关闭 并记录打开顺序）
 * @param {HTMLElement} overlay
 * @param {Function} 关闭函数
 */
export function 注册弹窗关闭(overlay, 关闭函数) {
    if (!overlay) return;
    overlay._nca关闭 = typeof 关闭函数 === "function" ? 关闭函数 : () => overlay.remove();
    const idx = _弹窗栈.indexOf(overlay);
    if (idx !== -1) _弹窗栈.splice(idx, 1);
    _弹窗栈.push(overlay);
}

/** 取最上层仍挂载在文档中的弹窗（自动剔除已移除的弹窗） */
export function 获取最上层弹窗() {
    for (let i = _弹窗栈.length - 1; i >= 0; i--) {
        if (!_弹窗栈[i].isConnected) _弹窗栈.splice(i, 1);
    }
    return _弹窗栈.length ? _弹窗栈[_弹窗栈.length - 1] : null;
}

/**
 * 管理弹窗焦点：打开时聚焦首个可聚焦元素，Tab 在弹窗内循环，关闭后恢复原焦点
 * @param {HTMLElement} overlay
 * @param {HTMLElement} panel
 */
export function 管理弹窗焦点(overlay, panel) {
    if (!overlay || !panel) return;
    const 原焦点 = document.activeElement;
    _弹窗焦点恢复.set(overlay, 原焦点);
    const 可聚焦列表 = () => Array.from(panel.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), '
        + 'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((el) => {
        if (el === document.activeElement) return true;
        if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return false;
        return true;
    });
    const 首个 = 可聚焦列表()[0];
    if (首个) {
        try { 首个.focus({ preventScroll: true }); } catch (_) { try { 首个.focus(); } catch (_) {} }
    } else {
        panel.setAttribute("tabindex", "-1");
        try { panel.focus({ preventScroll: true }); } catch (_) {}
    }
    const onKeydown = (e) => {
        if (e.key !== "Tab") return;
        const 列表 = 可聚焦列表();
        if (!列表.length) { e.preventDefault(); return; }
        const 首 = 列表[0];
        const 尾 = 列表[列表.length - 1];
        if (e.shiftKey) {
            if (document.activeElement === 首 || !panel.contains(document.activeElement)) {
                e.preventDefault();
                尾.focus();
            }
        } else if (document.activeElement === 尾 || !panel.contains(document.activeElement)) {
            e.preventDefault();
            首.focus();
        }
    };
    overlay.addEventListener("keydown", onKeydown);
    const 观察器 = new MutationObserver(() => {
        if (overlay.isConnected) return;
        观察器.disconnect();
        overlay.removeEventListener("keydown", onKeydown);
        const 原 = _弹窗焦点恢复.get(overlay);
        _弹窗焦点恢复.delete(overlay);
        const 焦点已转移 = document.activeElement && document.activeElement !== document.body
            && document.activeElement !== 原;
        if (!焦点已转移 && 原 && 原 !== document.body && typeof 原.focus === "function" && document.contains(原)) {
            try { 原.focus({ preventScroll: true }); } catch (_) { try { 原.focus(); } catch (_) {} }
        }
    });
    观察器.observe(document.body, { childList: true, subtree: true });
}

// ============================================================
// 区域：防抖与定时器管理
// ============================================================

/**
 * 创建防抖函数（trailing 模式）
 * @param {Function} fn - 被防抖的原始函数
 * @param {number} [delayMs=300] - 防抖延迟毫秒数
 * @returns {Function & {cancel: Function}} 防抖后的函数，附带 cancel() 方法
 */
export function createDebounce(fn, delayMs = 300) {
    let tid = null;
    const debounced = (...args) => {
        clearTimeout(tid);
        tid = setTimeout(() => fn(...args), delayMs);
    };
    debounced.cancel = () => { clearTimeout(tid); tid = null; };
    return debounced;
}

// ─── 面板定时器追踪（增强版）──────────────────────────────────
const _panelTimers = new Map(); // id -> { createdAt, name }

export function trackPanelTimer(id, name = 'unnamed') {
    _panelTimers.set(id, { createdAt: Date.now(), name });
    return id;
}

export function clearPanelTimers() {
    _panelTimers.forEach((meta, id) => clearTimeout(id));
    _panelTimers.clear();
}

export function removePanelTimer(id) {
    if (_panelTimers.has(id)) {
        clearTimeout(id);
        _panelTimers.delete(id);
    }
}

// ============================================================
// 区域：DOM 工具
// ============================================================

/**
 * DOM 元素工厂函数——快速创建并配置 HTML 元素
 * @param {string} tag - 标签名
 * @param {Object} [attrs={}] - 属性对象，支持 class/style/on事件/html/text 等快捷键
 * @param {Array|HTMLElement|string} [children=[]] - 子节点数组或单个子节点
 * @returns {HTMLElement} 创建的 DOM 元素
 */
export function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    // 自动禁用输入框历史记录（autocomplete）
    if (tag === "input" || tag === "textarea" || tag === "form") {
        node.setAttribute("autocomplete", "off");
    }
    for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") node.className = v;
        else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
        else if (k.startsWith("on") && k.length > 2) node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === "html") node.innerHTML = v;
        else if (k === "text") node.textContent = v;
        else node.setAttribute(k, v);
    }
    for (const child of Array.isArray(children) ? children : [children]) {
        if (!child) continue;
        node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
}

/**
 * 禁止外部翻译改写——给本插件根级容器加翻译豁免标记
 * - translate="no" + class notranslate：浏览器翻译（Chrome/Edge/Google 翻译）通用豁免；
 * - class lite-search-item-type：ComfyUI-Chinese-Translation 翻译插件 excludeClass 黑名单类，
 *   其 tSkip() 用 closest() 匹配，祖先带该类即整棵子树跳过翻译改写；
 *   宿主前端 CSS 中该类仅存在复合选择器 .litegraph.lite-search-item-type（需同时带
 *   litegraph 类才生效），单独加此类无任何样式副作用。
 * 仅作用于本插件自建的根 DOM，不影响宿主与其它插件。
 * @param {HTMLElement} node - 需要豁免翻译的根容器
 * @returns {HTMLElement} 原样返回该容器（便于链式使用）
 */
export function 标记禁止翻译(node) {
    if (!node || !node.setAttribute) return node;
    node.setAttribute("translate", "no");
    node.classList.add("notranslate", "lite-search-item-type");
    return node;
}

/**
 * 注入关键伪元素样式——JS 直接向 document.head 挂 <style>（双保险）
 * 背景：@import 链加载的 CSS 文件中同名规则在浏览器端曾出现未进 CSSOM 不渲染的
 * 异常，而 JS 注入的 <style> 同规则立即生效。CSS 文件中的规则保留，此处逐字
 * 重复一份，双重声明结果一致无渲染差异。
 * 幂等：以固定 id 查重，已存在即返回。
 */
export function 注入关键样式() {
    if (document.getElementById("nca-critical-label-css")) return;
    const style = document.createElement("style");
    style.id = "nca-critical-label-css";
    style.textContent = `
.nc-tab::before { content: attr(data-nca-label); }
.nca-switch-btn::before { content: attr(data-nca-label); }
.nca-unload-btn::before { content: attr(data-nca-label); }
.nca-viz-mode-btn::before { content: attr(data-nca-label); }
`;
    document.head.appendChild(style);
}

const _按需样式状态 = new Map();

/**
 * 按需加载非关键 CSS（避免打开侧边栏时一次性解析全部样式表）
 * @param {string} name - 样式文件名（位于 前端/样式/）
 * @returns {Promise<void>} 加载完成/失败均 resolve
 */
export function 确保样式表(name) {
    const href = new URL(`./样式/${name}`, import.meta.url).href;
    if (_按需样式状态.has(href)) return _按需样式状态.get(href);
    const existing = document.querySelector(`link[data-nca-style-lazy][href="${href}"]`);
    if (existing) {
        const done = Promise.resolve();
        _按需样式状态.set(href, done);
        return done;
    }
    const promise = new Promise((resolve) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.dataset.ncaStyleLazy = "true";
        link.href = href;
        link.onload = () => resolve();
        link.onerror = () => resolve();
        document.head.appendChild(link);
    });
    _按需样式状态.set(href, promise);
    return promise;
}

// ============================================================
// 区域：Markdown 渲染与 XSS 消毒
// ============================================================
// HTML 转义工具
export function _转义HTML(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * 安全纯文本渲染：DOMPurify 未加载完成时使用
 * 转义所有 HTML 标签，仅保留纯文本 + 换行
 */
function _安全纯文本渲染(text) {
    if (!text) return "";
    // DOMPurify 未就绪时隐藏思考内容，仅显示占位提示
    let cleanText = text
        .replace(/<(?:think|thinking)>[\s\S]*?<\/(?:think|thinking)>/g, '\u23ce[\u601d\u8003\u8fc7\u7a0b]\u23ce')
        .replace(/<(?:think|thinking)>[\s\S]*$/g, '\u23ce[\u601d\u8003\u4e2d...]\u23ce');
    return _转义HTML(cleanText).replace(/\n/g, "<br>");
}

// ─── Diff 代码渲染辅助 ─────────────────────────────────────

/**
 * 渲染 diff 代码块（用于 raw 未转义内容，如 marked.js 输出）
 * 逐行检测前缀并包裹对应 CSS 类 span
 */
function _渲染Diff代码(code) {
    if (!code) return '';
    const lines = code.split('\n');
    return lines.map(line => {
        const escaped = _转义HTML(line);
        if (line.startsWith('+++') || line.startsWith('---')) {
            return `<span class="nca-diff-meta">${escaped}</span>`;
        } else if (line.startsWith('@@')) {
            return `<span class="nca-diff-hunk">${escaped}</span>`;
        } else if (line.startsWith('+')) {
            return `<span class="nca-diff-add">${escaped}</span>`;
        } else if (line.startsWith('-')) {
            return `<span class="nca-diff-del">${escaped}</span>`;
        } else {
            return `<span class="nca-diff-ctx">${escaped}</span>`;
        }
    }).join('\n');
}

/**
 * 包装已转义的 diff 行（用于 _正则Markdown渲染，内容已被整体转义）
 * 仅添加 span 标签，不做额外转义
 */
function _包装Diff行(code) {
    if (!code) return '';
    const lines = code.split('\n');
    return lines.map(line => {
        if (line.startsWith('+++') || line.startsWith('---')) {
            return `<span class="nca-diff-meta">${line}</span>`;
        } else if (line.startsWith('@@')) {
            return `<span class="nca-diff-hunk">${line}</span>`;
        } else if (line.startsWith('+')) {
            return `<span class="nca-diff-add">${line}</span>`;
        } else if (line.startsWith('-')) {
            return `<span class="nca-diff-del">${line}</span>`;
        } else {
            return `<span class="nca-diff-ctx">${line}</span>`;
        }
    }).join('\n');
}

// 原有正则渲染——作为 marked.js 加载前/失败时的降级方案
function _正则Markdown渲染(text) {
    if (!text) return "";
    let html = text
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    // 代码块 — 带语言标签和复制按钮
    html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
        const langLabel = lang ? `<span class="nca-code-lang">${lang}</span>` : "";
        // diff 语言特殊渲染：逐行着色（code 已被转义，仅需包装 span）
        if (lang === 'diff' || lang === 'patch') {
            return `<pre>${langLabel}<code class="lang-diff nca-diff-block">${_包装Diff行(code.trim())}</code><button class="nca-code-copy" title="复制">复制</button></pre>`;
        }
        return `<pre>${langLabel}<code class="language-${lang}">${code.trim()}</code><button class="nca-code-copy" title="复制">复制</button></pre>`;
    });

    // 行内代码
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    // 粗体
    html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    // 斜体
    html = html.replace(/\*(.+?)\*/g, "<em>$1</em>");
    // 链接（先处理图片，避免被链接正则匹配）
    html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" loading="lazy">');
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');
    // 段落
    html = html.replace(/\n\n/g, "</p><p>");
    // 单换行
    html = html.replace(/\n/g, "<br>");
    html = `<p>${html}</p>`;

    return html;
}

// ─── marked.js 高性能渲染 ────────────────────────────────────
let _markedLib = null;
let _markedLoading = null;
let _markedRenderer = null;

// ─── Prism.js 语法高亮 ──────────────────────────────────────
let _prismLoaded = null; // null=未加载, Promise=加载中

/**
 * 通用脚本加载器（支持自定义属性，如 data-manual）
 * 返回 Promise，加载成功 resolve，失败 reject 并移除 script 标签
 */
function _加载脚本(url, attrs = {}) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = url;
        script.async = true;
        for (const [k, v] of Object.entries(attrs)) script.setAttribute(k, v);
        script.onload = () => resolve();
        script.onerror = () => { script.remove(); reject(new Error('加载失败: ' + url)); };
        document.head.appendChild(script);
    });
}

// ─── DOMPurify XSS 消毒 ──────────────────────────────────────
// 三级降级防线：DOMPurify(CDN) → _本地消毒(DOMParser 白名单) → _转义HTML(全转义)
let _domPurifyLib = null;
let _domPurifyLoading = null;
let _cdnDegradedNotified = false;

// 本地消毒白名单——仅放行 Markdown 渲染所需安全标签/属性
const _本地允许标签 = new Set([
    'p','br','strong','em','b','i','u','s','del','code','pre',
    'ul','ol','li','a','h1','h2','h3','h4','h5','h6','blockquote',
    'table','thead','tbody','tr','td','th','span','div','img','hr',
    'details','summary','button'
]);
const _本地允许属性 = new Set(['href','src','alt','title','class','id','target','rel','open','disabled','loading']);

// 在生成/处理链接时，验证 href 协议白名单
function _验证链接安全(href) {
    if (!href) return '#';
    const trimmed = href.trim().toLowerCase();
    // 只允许 http、https 和相对路径
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') ||
        trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../') ||
        trimmed.startsWith('#')) {
        return href;
    }
    // 危险协议 (javascript:, data:, vbscript: 等)
    return '#';
}

/**
 * 本地降级消毒：DOMPurify CDN 不可用时使用
 * 依赖浏览器原生 DOMParser + TreeWalker，无外部依赖
 * 策略：白名单标签/属性 + 协议过滤 + 移除 on* 事件处理器
 */
function _本地消毒(html) {
    if (typeof DOMParser === 'undefined' || typeof NodeFilter === 'undefined') {
        return _转义HTML(html); // 三级兜底：极端环境无 DOM API
    }
    try {
        const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
        const root = doc.body.firstChild;
        if (!root) return '';
        // 先收集所有元素节点，再统一处理（避免修改时影响遍历）
        const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        const nodes = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
        for (const node of nodes) {
            if (!node.parentNode) continue; // 父节点已被移除
            const tag = node.tagName.toLowerCase();
            if (!_本地允许标签.has(tag)) {
                // script/iframe/object/embed/form/input 等危险标签直接删除
                node.parentNode.removeChild(node);
                continue;
            }
            for (const attr of Array.from(node.attributes)) {
                const name = attr.name.toLowerCase();
                const value = (attr.value || '').trim();
                if (name.startsWith('on') || !_本地允许属性.has(name)) {
                    node.removeAttribute(attr.name); // 事件处理器与未授权属性
                } else if (name === 'href') {
                    node.setAttribute(attr.name, _验证链接安全(value)); // 阻断 javascript:/data: 等协议
                } else if (name === 'src' && !/^https?:/i.test(value)) {
                    node.removeAttribute(attr.name);
                }
            }
        }
        return root.innerHTML;
    } catch (e) {
        return _转义HTML(html);
    }
}

// DOMPurify 白名单配置——仅允许 Markdown 渲染必需的标签与属性
const _purifyConfig = {
    ALLOWED_TAGS: ['h1','h2','h3','h4','h5','h6','p','br','hr',
                   'strong','em','b','i','u','s','del',
                   'ul','ol','li',
                   'a','img',
                   'code','pre','span',
                   'blockquote',
                   'table','thead','tbody','tr','th','td',
                   'div','details','summary','button'],
    ALLOWED_ATTR: ['href','target','rel','src','alt','class','title','open','disabled'],
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ['target'],
};

/**
 * 异步加载 DOMPurify（CDN 延迟加载模式）
 * 加载完成后 简易Markdown渲染() 自动启用消毒
 */
export function 加载DOMPurify库() {
    if (_domPurifyLib) return Promise.resolve(_domPurifyLib);
    if (window.DOMPurify) {
        _domPurifyLib = window.DOMPurify;
        return Promise.resolve(_domPurifyLib);
    }
    if (_domPurifyLoading) return _domPurifyLoading;

    // 本地优先，CDN 回退；import.meta.url 可正确解析 ComfyUI 模块路径
    const _purifyLocalPath = new URL('./lib/purify.min.js', import.meta.url).href;
    const _purifyCdnPath = 'https://cdn.jsdelivr.net/npm/dompurify@3.2.4/dist/purify.min.js';

    _domPurifyLoading = new Promise((resolve, reject) => {
        const onLoad = () => {
            _domPurifyLib = window.DOMPurify;
            // 通知消息渲染器：DOMPurify 已就绪，可安全重新渲染
            window.dispatchEvent(new CustomEvent('nca-dompurify-ready'));
            resolve(_domPurifyLib);
        };
        const onError = (e) => {
            _domPurifyLoading = null;
            console.warn('[节点梦工厂] DOMPurify 加载失败，降级使用本地消毒（DOMParser 白名单）');
            // 通知消息渲染器：DOMPurify 加载失败，用 _本地消毒 重渲染待处理消息
            window.dispatchEvent(new CustomEvent('nca-dompurify-failed'));
            reject(e);
        };
        const script = document.createElement('script');
        script.src = _purifyLocalPath;
        script.async = true;
        script.onload = onLoad;
        script.onerror = () => {
            // 本地加载失败，回退到 CDN
            console.warn('[节点梦工厂] DOMPurify 本地加载失败，回退到 CDN');
            script.remove();
            const cdnScript = document.createElement('script');
            cdnScript.src = _purifyCdnPath;
            cdnScript.async = true;
            cdnScript.onload = onLoad;
            cdnScript.onerror = onError;
            document.head.appendChild(cdnScript);
        };
        document.head.appendChild(script);
    });
    return _domPurifyLoading;
}

/**
 * 异步加载 marked.js（CDN 延迟加载模式）
 * 加载完成后后续 Markdown 调用自动切换到高性能渲染
 */
export function 加载Marked库() {
    if (_markedLib) return Promise.resolve(_markedLib);
    if (window.marked) {
        _markedLib = window.marked;
        _配置Marked();
        return Promise.resolve(_markedLib);
    }
    if (_markedLoading) return _markedLoading;

    // 本地优先，CDN 回退；import.meta.url 可正确解析 ComfyUI 模块路径
    const _markedLocalPath = new URL('./lib/marked.min.js', import.meta.url).href;
    const _markedCdnPath = 'https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js';

    _markedLoading = new Promise((resolve, reject) => {
        const onLoad = () => {
            _markedLib = window.marked;
            try { _配置Marked(); } catch (e) { console.warn('[节点梦工厂] marked 配置失败:', e); }
            resolve(_markedLib);
        };
        const onError = (e) => {
            _markedLoading = null;
            console.warn('[节点梦工厂] marked.js 加载失败，降级使用正则渲染');
            reject(e);
        };
        const script = document.createElement('script');
        script.src = _markedLocalPath;
        script.async = true;
        script.onload = onLoad;
        script.onerror = () => {
            // 本地加载失败，回退到 CDN
            console.warn('[节点梦工厂] marked.js 本地加载失败，回退到 CDN');
            script.remove();
            const cdnScript = document.createElement('script');
            cdnScript.src = _markedCdnPath;
            cdnScript.async = true;
            cdnScript.onload = onLoad;
            cdnScript.onerror = onError;
            document.head.appendChild(cdnScript);
        };
        document.head.appendChild(script);
    });
    return _markedLoading;
}

function _配置Marked() {
    if (!_markedLib) return;
    // 自定义 renderer——保持代码块语言标签和复制按钮 UI 一致
    _markedRenderer = new _markedLib.Renderer();
    _markedRenderer.code = function(code, language) {
        // marked@12 部分版本会传入对象
        if (typeof code === 'object' && code !== null) {
            language = code.lang || language;
            code = code.text || '';
        }
        const lang = (language || '').toString().trim();
        const langLabel = lang ? `<span class="nca-code-lang">${_转义HTML(lang)}</span>` : '';
        // diff 语言特殊渲染：逐行着色
        if (lang === 'diff' || lang === 'patch') {
            return `<pre>${langLabel}<code class="lang-diff nca-diff-block">${_渲染Diff代码(code)}</code><button class="nca-code-copy" title="复制">复制</button></pre>`;
        }
        return `<pre>${langLabel}<code class="language-${_转义HTML(lang)}">${_转义HTML(code)}</code><button class="nca-code-copy" title="复制">复制</button></pre>`;
    };
    // XSS 安全：marked 默认透传原始 HTML，强制转义
    _markedRenderer.html = function(html) {
        if (typeof html === 'object' && html !== null) html = html.text || html.raw || '';
        return _转义HTML(html);
    };
    // 链接默认新窗口打开
    _markedRenderer.link = function(href, title, text) {
        if (typeof href === 'object' && href !== null) {
            title = href.title;
            text = href.text;
            href = href.href;
        }
        const t = title ? ` title="${_转义HTML(title)}"` : '';
        return `<a href="${_转义HTML(href || '')}" target="_blank" rel="noopener noreferrer"${t}>${text}</a>`;
    };
    // 图片懒加载
    _markedRenderer.image = function(href, title, text) {
        if (typeof href === 'object' && href !== null) {
            title = href.title;
            text = href.text;
            href = href.href;
        }
        const t = title ? ` title="${_转义HTML(title)}"` : '';
        const alt = text ? ` alt="${_转义HTML(text)}"` : '';
        return `<img src="${_转义HTML(href || '')}"${alt}${t} loading="lazy">`;
    };

    _markedLib.setOptions({
        breaks: true,       // 换行符转 <br>
        gfm: true,          // GitHub Flavored Markdown（含表格）
        headerIds: false,   // 不添加 header ID
        mangle: false,      // 不转义邮箱
        renderer: _markedRenderer,
    });
}

/**
 * 主 Markdown 渲染入口
 * - 已加载 marked.js → 高性能渲染（GFM 表格等）
 * - 未加载 → 降级到正则渲染（保持首屏可用）
 */
// ─── 思考内容折叠处理 ──────────────────────────────────────

/**
 * 从文本中提取 <think>/<thinking> 标签内容，替换为占位符
 * 返回 { text: 处理后文本, blocks: 思考内容块数组 }
 */
function _提取思考内容(text) {
    const blocks = [];
    let result = text;

    // 1. 闭合的 <think>...</think> 和 <thinking>...</thinking>
    result = result.replace(
        /<(think|thinking)>([\s\S]*?)<\/\1>/g,
        (_, tag, content) => {
            const idx = blocks.length;
            blocks.push({ content: content.trim(), streaming: false });
            return `\n\n\u27e6NCA_THINK_${idx}\u27e7\n\n`;
        }
    );

    // 2. 未闭合的 <think> 或 <thinking>（流式生成中）
    result = result.replace(
        /<(think|thinking)>([\s\S]*)$/g,
        (_, tag, content) => {
            const idx = blocks.length;
            blocks.push({ content: content.trim(), streaming: true });
            return `\n\n\u27e6NCA_THINK_${idx}\u27e7\n\n`;
        }
    );

    // 3. 孤立的闭合标签清理
    // 原因：TextIteratorStreamer 的 skip_special_tokens=True 会跳过 <think> 特殊 token，
    // 但 </think> 不是特殊 token，会作为普通文本保留。
    // 此时开头 <think> 已被 tokenizer 移除，只剩 </think> 残留。
    // 将孤立的 </think> 或 </thinking> 及其前面的思考内容折叠为一个已完成的思考块。
    result = result.replace(
        /([\s\S]*?)<\/(think|thinking)>/g,
        (_, content, tag) => {
            const trimmed = content.trim();
            if (!trimmed) return '';
            const idx = blocks.length;
            blocks.push({ content: trimmed, streaming: false });
            return `\n\n\u27e6NCA_THINK_${idx}\u27e7\n\n`;
        }
    );

    return { text: result, blocks };
}

/**
 * 将占位符替换为 <details> 折叠 HTML
 */
function _恢复思考内容(html, blocks) {
    if (!blocks || blocks.length === 0) return html;

    for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        const summary = block.streaming ? '\u{1F4AD} \u601d\u8003\u4e2d...' : '\u{1F4AD} \u601d\u8003\u8fc7\u7a0b';
        const openAttr = block.streaming ? ' open' : '';
        // 思考内容用 Markdown 渲染（不再递归处理 thinking 标签）
        const innerHtml = _渲染无思考Markdown(block.content);
        const detailsHtml = `<details class="nca-thinking-block"${openAttr}><summary>${summary}</summary><div class="nca-thinking-content">${innerHtml}</div></details>`;

        // 替换 <p>\u27e6NCA_THINK_i\u27e7</p> 或独立的 \u27e6NCA_THINK_i\u27e7
        const pattern = new RegExp(
            `<p>\\s*\u27e6NCA_THINK_${i}\u27e7\\s*<\/p>|\u27e6NCA_THINK_${i}\u27e7`,
            'g'
        );
        html = html.replace(pattern, detailsHtml);
    }

    return html;
}

/**
 * 内部 Markdown 渲染（不处理 thinking 标签，避免递归）
 */
function _渲染无思考Markdown(text) {
    if (!text) return "";
    let result;
    if (_markedLib) {
        try {
            result = _markedLib.parse(text, { renderer: _markedRenderer });
        } catch (e) {
            result = _正则Markdown渲染(text);
        }
    } else {
        result = _正则Markdown渲染(text);
    }
    if (_domPurifyLib) {
        try {
            return _domPurifyLib.sanitize(result, _purifyConfig);
        } catch (e) {
            return _本地消毒(result);
        }
    }
    return _本地消毒(result);
}

export function 简易Markdown渲染(text) {
    if (!text) return "";
    // DOMPurify 正在异步加载中：使用纯文本渲染（转义所有 HTML）避免 XSS 风险
    // 加载完成后派发 nca-dompurify-ready 事件，消息渲染器监听后重新渲染
    // 加载失败时 _domPurifyLoading 被置 null，降级到 markdown + _本地消毒
    if (!_domPurifyLib && _domPurifyLoading) {
        return _安全纯文本渲染(text);
    }

    // 提取思考内容，替换为占位符（避免被 Markdown 解析器破坏）
    const { text: processedText, blocks } = _提取思考内容(text);

    let result;
    if (_markedLib) {
        try {
            result = _markedLib.parse(processedText, { renderer: _markedRenderer });
        } catch (e) {
            console.warn('[节点梦工厂] marked 渲染失败，降级:', e);
            result = _正则Markdown渲染(processedText);
        }
    } else {
        result = _正则Markdown渲染(processedText);
    }
    // DOMPurify 已加载完成时直接消毒；否则降级到 _本地消毒
    if (_domPurifyLib) {
        try {
            result = _domPurifyLib.sanitize(result, _purifyConfig);
        } catch (e) {
            console.warn('[节点梦工厂] DOMPurify 消毒失败，降级本地消毒:', e);
            result = _本地消毒(result);
        }
    } else {
        result = _本地消毒(result);
    }

    // 将占位符替换为 <details> 折叠 HTML
    if (blocks.length > 0) {
        result = _恢复思考内容(result, blocks);
    }

    return result;
}

// ─── Prism.js 语法高亮加载与应用 ────────────────────────────
/**
 * 异步加载 Prism.js（本地优先，CDN 回退）
 * 使用 autoloader 插件按需加载语言组件，无需手动管理语言包
 * 加载失败时降级为纯文本渲染，不影响功能
 */
export function 加载Prism库() {
    if (typeof Prism !== 'undefined') return Promise.resolve(true);
    if (_prismLoaded) return _prismLoaded;

    const _prismLocalPath = new URL('./lib/prism.min.js', import.meta.url).href;
    const _prismAutoloaderLocalPath = new URL('./lib/prism-autoloader.min.js', import.meta.url).href;
    const _prismCssLocalPath = new URL('./lib/prism-theme.css', import.meta.url).href;
    const _prismCdnPath = 'https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/prism.min.js';
    const _prismAutoloaderCdnPath = 'https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/plugins/autoloader/prism-autoloader.min.js';
    const _prismComponentsCdn = 'https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/components/';

    // 加载 Prism CSS 主题（仅 token 着色，容器样式由项目 CSS 控制）
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = _prismCssLocalPath;
    document.head.appendChild(link);

    _prismLoaded = (async () => {
        // 本地优先，CDN 回退；data-manual 禁用 Prism 自动高亮（由 应用Prism高亮 手动控制）
        for (const [corePath, autoloaderPath] of [
            [_prismLocalPath, _prismAutoloaderLocalPath],
            [_prismCdnPath, _prismAutoloaderCdnPath],
        ]) {
            try {
                await _加载脚本(corePath, { 'data-manual': '' });
                if (typeof Prism !== 'undefined') Prism.manual = true;
                await _加载脚本(autoloaderPath);
                if (typeof Prism !== 'undefined') {
                    // 配置 autoloader 语言组件 CDN 路径（本地加载时需要）
                    if (Prism.plugins && Prism.plugins.autoloader) {
                        Prism.plugins.autoloader.languages_path = _prismComponentsCdn;
                    }
                    return true;
                }
            } catch (_) { /* 尝试下一个源 */ }
        }
        _prismLoaded = null;
        console.warn('[节点梦工厂] Prism.js 加载失败，代码块保持纯文本渲染');
        return false;
    })();
    return _prismLoaded;
}

/**
 * 对容器内所有带 language- class 的代码块应用 Prism 高亮
 * 幂等：通过 data-prism-highlighted 属性防止重复高亮
 * 异步：Prism 未加载时先触发加载，加载完成后自动高亮
 */
export function 应用Prism高亮(container) {
    if (!container) return;
    const codes = container.querySelectorAll('pre code[class*="language-"]:not([data-prism-highlighted])');
    if (codes.length === 0) return;
    加载Prism库().then(loaded => {
        if (!loaded || typeof Prism === 'undefined') return;
        codes.forEach(el => {
            if (el.hasAttribute('data-prism-highlighted')) return;
            el.setAttribute('data-prism-highlighted', '1');
            try { Prism.highlightElement(el); } catch (_) {}
        });
    });
}

// 模块加载即触发 marked.js 与 DOMPurify 异步预加载（不阻塞）；Prism 在代码块渲染时按需加载
if (typeof window !== 'undefined') {
    加载Marked库().catch(() => { /* 失败时静默降级 */ });
    加载DOMPurify库().catch(() => {
        // 失败时由 _本地消毒 / _转义HTML 兜底，并提示用户一次
        if (!_cdnDegradedNotified) {
            _cdnDegradedNotified = true;
            try { Toast.info("部分资源使用离线模式加载"); } catch (_) {}
        }
    });
}

// ============================================================
// 区域：Toast 通知系统
// ============================================================
// 类型：success / warning / error / info
// 多 Toast 自动堆叠；error 默认 5s，其它 3s
export const Toast = {
    _container: null,

    _getContainer() {
        if (!this._container || !this._container.parentNode) {
            this._container = document.createElement('div');
            this._container.className = 'nca-toast-container';
            // Toast 容器可能直挂 document.body（sidebarRoot 防护覆盖不到），单独加翻译豁免
            标记禁止翻译(this._container);
            // 优先挂载到侧边栏根容器内部
            const sidebarRoot = document.querySelector('.nca-sidebar-root');
            if (sidebarRoot) {
                sidebarRoot.appendChild(this._container);
            } else {
                document.body.appendChild(this._container);
            }
        }
        return this._container;
    },

    show(message, type = 'info', duration) {
        if (duration === undefined) duration = type === 'error' ? 5000 : 3000;
        const container = this._getContainer();
        const icons = { success: '✓', warning: '⚠', error: '✗', info: 'ℹ' };

        const toast = document.createElement('div');
        toast.className = `nca-toast nca-toast-${type}`;

        const iconEl = document.createElement('span');
        iconEl.className = 'nca-toast-icon';
        iconEl.textContent = icons[type] || icons.info;

        const msgEl = document.createElement('span');
        msgEl.className = 'nca-toast-msg';
        msgEl.textContent = String(message ?? '');

        const closeBtn = document.createElement('button');
        closeBtn.className = 'nca-toast-close';
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', t('common.close'));
        closeBtn.textContent = '×';
        closeBtn.onclick = () => this._dismiss(toast);

        toast.appendChild(iconEl);
        toast.appendChild(msgEl);
        toast.appendChild(closeBtn);
        container.appendChild(toast);

        // 入场动画
        requestAnimationFrame(() => toast.classList.add('nca-toast-show'));

        // 自动消失
        if (duration > 0) {
            const tid = setTimeout(() => this._dismiss(toast), duration);
            toast._ncaTimer = tid;
        }
        return toast;
    },

    _dismiss(toast) {
        if (!toast || toast._ncaDismissed) return;
        toast._ncaDismissed = true;
        if (toast._ncaTimer) clearTimeout(toast._ncaTimer);
        toast.classList.add('nca-toast-hide');
        setTimeout(() => toast.remove(), 300);
    },

    success(msg, duration) { return this.show(msg, 'success', duration); },
    warning(msg, duration) { return this.show(msg, 'warning', duration); },
    error(msg, duration)   { return this.show(msg, 'error', duration); },
    info(msg, duration)    { return this.show(msg, 'info', duration); },
};

// ============================================================
// 区域：图片与附件处理
// ============================================================
const _visionCapabilityCache = {};
let _visionWarningDismissed = false;
// 全局模型上下文，由交互与状态.js 更新，避免循环导入
let _当前模型上下文 = { model_source: '', model_name: '' };

export function 设置当前模型上下文(ctx) {
    _当前模型上下文 = ctx;
    // 模型变更时清除缓存
    Object.keys(_visionCapabilityCache).forEach(k => delete _visionCapabilityCache[k]);
    _visionWarningDismissed = false;
}

export async function 检查模型视觉能力() {
    try {
        const params = new URLSearchParams();
        if (_当前模型上下文.model_source) {
            params.set("model_source", _当前模型上下文.model_source);
        }
        if (_当前模型上下文.model_name) {
            params.set("model_name", _当前模型上下文.model_name);
        }
        const qs = params.toString();
        const url = qs ? `${NCA_API_BASE}/model-capabilities?${qs}` : `${NCA_API_BASE}/model-capabilities`;
        const resp = await fetch(url);
        if (!resp.ok) return { supports_vision: false, model_source: '', model_name: '' };
        const json = await resp.json();
        const data = json.data || json;
        // 缓存结果
        const key = `${data.model_source || ''}:${data.model_name || ''}`;
        _visionCapabilityCache[key] = data.supports_vision;
        return data;
    } catch (e) {
        return { supports_vision: false, model_source: '', model_name: '' };
    }
}

/**
 * 在 inputArea（.nca-input-area）上方显示视觉不支持警告横幅
 * @param {HTMLElement} inputArea - 输入区域的 DOM 元素
 * @returns {Function} 移除横幅的函数
 */
export async function 显示视觉能力警告(inputArea) {
    if (_visionWarningDismissed) return null;
    // 已有警告则不重复
    const existing = inputArea.parentElement?.querySelector('.nca-vision-warning');
    if (existing) return null;

    const data = await 检查模型视觉能力();
    if (data.supports_vision) return null;
    if (_visionWarningDismissed) return null;

    确保样式表('监控与警告.css');
    const banner = el("div", { class: "nca-vision-warning" }, [
        el("span", { text: t("chat.vision_warning") }),
        el("span", { class: "nca-warning-close", text: "×" }),
    ]);
    banner.querySelector('.nca-warning-close').addEventListener('click', () => {
        _visionWarningDismissed = true;
        banner.remove();
    });
    // 插入到 inputArea 之前
    inputArea.parentElement.insertBefore(banner, inputArea);
    return () => banner.remove();
}

export function 移除视觉能力警告(inputArea) {
    const banner = inputArea.parentElement?.querySelector('.nca-vision-warning');
    if (banner) banner.remove();
}

// ─── 图片压缩工具 ─────────────────────────────────────────
/**
 * 将图片 data URL 压缩为缩略图（用于会话内显示，原图仍发给模型）
 * @param {string} dataUrl - 原始 data URL
 * @param {number} maxSize - 缩略图最大边长（px）
 * @returns {Promise<string>} 压缩后的 data URL
 */
export function 压缩图片缩略(dataUrl, maxSize = 300) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const scale = Math.min(maxSize / img.width, maxSize / img.height, 1);
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/jpeg', 0.7));
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
    });
}

const _附件图片类型 = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/**
 * 为用户消息气泡追加附件缩略图（异步压缩，不阻塞渲染）
 * 图片附件（含 base64 data）→ 缩略图；非图片附件或无 data 的历史附件 → 扩展名图标+文件名卡片
 * @param {HTMLElement} msgBody - 消息体 DOM
 * @param {Array} attachments - 附件列表 [{name, type, size, data?}]
 */
export async function 追加附件缩略图(msgBody, attachments) {
    if (!attachments || attachments.length === 0) return;
    const container = el('div', { class: 'nca-msg-attachments' });
    const 待压缩 = [];
    for (const att of attachments) {
        const 是图片 = _附件图片类型.includes(att.type);
        if (是图片 && att.data) {
            const thumb = el('img', { class: 'nca-msg-attach-thumb', title: att.name || '' });
            thumb.style.cssText = 'max-width:200px;max-height:150px;border-radius:6px;border:1px solid var(--nca-border);cursor:pointer;object-fit:cover;';
            // 先放原图占位，压缩完成后替换
            thumb.src = att.data;
            container.appendChild(thumb);
            待压缩.push({ thumb, data: att.data });
        } else {
            // 非图片附件或历史消息（后端仅持久化 name/type/size）→ 文件名卡片（复用 输入与附件.css 样式类）
            const ext = ((att.name || '').split('.').pop() || 'FILE').toUpperCase().slice(0, 6);
            container.appendChild(el('div', { class: 'nca-attach-card', title: att.name || '' }, [
                el('div', { class: 'nca-attach-icon', text: 是图片 ? 'IMG' : ext }),
                el('span', { class: 'nca-attach-name', text: att.name || t('chat.attachment') }),
            ]));
        }
    }
    if (!container.childNodes.length) return;
    msgBody.appendChild(container);
    // 异步压缩图片缩略图
    for (const { thumb, data } of 待压缩) {
        try {
            thumb.src = await 压缩图片缩略(data);
        } catch (_) { /* 保留原图 */ }
    }
}

// ─── 消息行内编辑公共脚手架 ─────────────────────────────────
/**
 * 在消息气泡内构建行内编辑器（主聊天与面板会话共用）：
 * textarea + 取消/确认按钮 + 自适应高度 + ESC 取消 / Ctrl(Cmd)+Enter 确认。
 * 差异逻辑由回调注入：
 * @param {HTMLElement} msgEl - 消息气泡元素（含 .nca-msg-body）
 * @param {string} 初始内容 - textarea 初始文本
 * @param {Object} callbacks
 * @param {Function} [callbacks.onCancel] - 取消恢复原内容后的额外处理 (msgEl) => void
 * @param {Function} callbacks.onConfirm - 非空校验通过后的确认处理 (newContent, { body, originalHTML }) => void
 */
export function 创建行内编辑器(msgEl, 初始内容, { onCancel, onConfirm }) {
    if (msgEl.classList.contains("nca-msg-editing")) return;

    msgEl.classList.add("nca-msg-editing");
    const body = msgEl.querySelector(".nca-msg-body");
    if (!body) return;
    const originalHTML = body.innerHTML;

    const textarea = el("textarea", { class: "nca-edit-textarea", spellcheck: "false" });
    textarea.value = 初始内容 || "";

    const cancelBtn = el("button", { class: "nca-edit-cancel", text: t("common.cancel") });
    const confirmBtn = el("button", { class: "nca-edit-confirm", text: t("chat.confirm_regen") });
    const actions = el("div", { class: "nca-edit-actions" }, [cancelBtn, confirmBtn]);

    body.innerHTML = "";
    body.appendChild(textarea);
    body.appendChild(actions);

    const 自适应高度 = () => {
        textarea.style.height = "auto";
        textarea.style.height = Math.min(textarea.scrollHeight, 300) + "px";
    };
    requestAnimationFrame(() => {
        textarea.focus();
        // 光标置于末尾
        try { textarea.setSelectionRange(textarea.value.length, textarea.value.length); } catch (_) {}
        自适应高度();
    });
    textarea.addEventListener("input", 自适应高度);

    // ESC 取消、Ctrl/Cmd+Enter 确认
    textarea.addEventListener("keydown", (e) => {
        if (e.key === "Escape") { e.preventDefault(); cancelBtn.click(); }
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); confirmBtn.click(); }
    });

    // 取消：恢复原始内容
    cancelBtn.addEventListener("click", () => {
        msgEl.classList.remove("nca-msg-editing");
        body.innerHTML = originalHTML;
        if (onCancel) onCancel(msgEl);
    });

    confirmBtn.addEventListener("click", () => {
        const newContent = textarea.value.trim();
        if (!newContent) {
            try { Toast.warning(t("chat.empty_content")); } catch (_) {}
            return;
        }
        onConfirm(newContent, { body, originalHTML });
    });
}

/**
 * 创建 ask_user 提问面板（问题 + 可选选项按钮 + 暂停提示）。
 * 主聊天与三面板（开发/优化/可视化）路径复用同一渲染实现，
 * 保证三个界面的结构化提问行为完全一致。
 * 全部 textContent 赋值防注入；选项点击后防重复并禁用全部按钮。
 * @param {Object} 提问数据 - { question: string, options: string[] }
 * @param {Function} 作答回调 - (选中文本) => void，由调用方决定如何把回复发回后端
 * @returns {HTMLElement} 面板 DOM（由调用方 append 到目标消息体）
 */
export function 创建提问面板(提问数据, 作答回调) {
    const 面板 = el("div", { class: "nca-ask-user-panel" });
    面板.appendChild(el("div", { class: "nca-ask-user-question", text: `❓ ${提问数据.question || ""}` }));
    const 选项列表 = Array.isArray(提问数据.options) ? 提问数据.options : [];
    if (选项列表.length > 0) {
        const 选项区 = el("div", { class: "nca-ask-user-options" });
        选项列表.forEach((opt) => {
            const btn = el("button", { class: "nca-ask-user-option-btn", text: opt });
            btn.type = "button";
            btn.addEventListener("click", () => {
                // 防重复点击：已作答后禁用全部选项
                if (面板.dataset.answered === "1") return;
                面板.dataset.answered = "1";
                选项区.querySelectorAll("button").forEach((b) => { b.disabled = true; });
                // 点击选项 = 以该选项为用户回复，由调用方发起新一轮
                if (typeof 作答回调 === "function") 作答回调(opt);
            });
            选项区.appendChild(btn);
        });
        面板.appendChild(选项区);
    }
    面板.appendChild(el("div", { class: "nca-ask-user-hint", text: t("chat.ask_user_hint") }));
    return 面板;
}

// ─── 全局禁用输入框历史记录 ────────────────────────────────────
// 捕获所有动态创建的 input/textarea（模板字符串、innerHTML 等）
(function _禁用全局自动填充() {
    const _禁用 = (root) => {
        if (!root || !root.querySelectorAll) return;
        for (const el of root.querySelectorAll('input, textarea')) {
            if (el.getAttribute('autocomplete') !== 'off') {
                el.setAttribute('autocomplete', 'off');
            }
        }
    };
    // 处理已有元素
    _禁用(document);
    // 监听后续动态添加的元素
    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            for (const node of m.addedNodes) {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') {
                        node.setAttribute('autocomplete', 'off');
                    }
                    _禁用(node);
                }
            }
        }
    });
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
})();
