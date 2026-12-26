// ═══════════════════════════════════════════════════════════════
// 记忆快捷操作.js — 聊天消息“记住这条”与本次记忆来源展示
// ═══════════════════════════════════════════════════════════════

import { el, Toast, 注册弹窗关闭, 管理弹窗焦点 } from "./工具函数.js";
import { t } from "./i18n.js";
import { 请求 } from "./交互与状态.js";

function 宿主() {
    return document.querySelector(".nca-sidebar-root") || document.body;
}

function 创建弹窗(titleText, bodyNode, 可关闭 = () => true) {
    const overlay = el("div", { class: "nca-overlay center-modal" });
    const modal = el("div", { class: "nca-modal nca-memory-modal" });
    const closeBtn = el("button", { class: "nca-icon-btn", type: "button", text: "✕" });
    const close = () => { if (可关闭()) overlay.remove(); };
    closeBtn.addEventListener("click", close);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
    modal.appendChild(el("div", { class: "nca-modal-header" }, [
        el("h3", { text: titleText }),
        closeBtn,
    ]));
    const body = el("div", { class: "nca-modal-body" });
    body.appendChild(bodyNode);
    modal.appendChild(body);
    overlay.appendChild(modal);
    宿主().appendChild(overlay);
    注册弹窗关闭(overlay, close);
    管理弹窗焦点(overlay, modal);
    return { modal, body, close, closeBtn };
}

export function 打开记住弹窗(content, pluginPath = "") {
    const text = String(content || "").trim();
    if (!text) return;
    const 插件目录 = String(pluginPath || "").trim();
    const preview = el("div", {
        class: "nca-memory-remember-preview",
        text: text.length > 500 ? `${text.slice(0, 500)}...` : text,
    });
    const body = el("div", { class: "nca-memory-modal-form" }, [
        el("div", { class: "nca-memory-hint", text: t("chat.remember_hint") }),
        preview,
    ]);
    let 提交中 = false;
    const modal = 创建弹窗(t("chat.remember_title"), body, () => !提交中);
    const 取消按钮 = el("button", {
        class: "nca-btn nca-btn-sm",
        type: "button",
        text: t("common.cancel"),
        onclick: modal.close,
    });
    const submit = async (scope) => {
        if (提交中) return;
        提交中 = true;
        取消按钮.disabled = true;
        modal.closeBtn.disabled = true;
        globalBtn.disabled = true;
        projectBtn.disabled = true;
        try {
            const payload = { scope, content: text };
            if (scope === "project") payload.plugin_path = 插件目录;
            const res = await 请求("POST", "/memories/remember", payload);
            if (!res?.success) throw new Error(res?.message || res?.error || t("chat.remember_fail"));
            Toast.show(
                res?.message || (scope === "global" ? t("chat.remember_global_ok") : t("chat.remember_project_ok")),
                "success"
            );
            提交中 = false;
            modal.close();
        } catch (e) {
            Toast.show(t("chat.remember_fail_msg", { error: e.message || e }), "error");
        } finally {
            提交中 = false;
            取消按钮.disabled = false;
            modal.closeBtn.disabled = false;
            globalBtn.disabled = false;
            projectBtn.disabled = !插件目录;
        }
    };
    const globalBtn = el("button", {
        class: "nca-btn nca-btn-sm",
        type: "button",
        text: t("chat.remember_global"),
        onclick: () => submit("global"),
    });
    const projectBtn = el("button", {
        class: "nca-btn nca-btn-sm",
        type: "button",
        text: t("chat.remember_project"),
        title: 插件目录 ? "" : t("chat.remember_project_need"),
        onclick: () => {
            if (!插件目录) {
                Toast.show(t("chat.remember_project_need"), "error");
                return;
            }
            submit("project");
        },
    });
    if (!插件目录) projectBtn.disabled = true;
    modal.body.appendChild(el("div", { class: "nca-memory-modal-actions" }, [
        取消按钮,
        globalBtn,
        projectBtn,
    ]));
}

function 来源类型(kind) {
    if (kind === "global") return t("chat.memory_source_global");
    if (kind === "project") return t("chat.memory_source_project");
    return "";
}

export function 渲染记忆来源(container, items) {
    if (!container) return;
    const old = container.querySelector(".nca-memory-sources");
    if (old) old.remove();
    if (!Array.isArray(items) || items.length === 0) return;

    const box = el("div", { class: "nca-memory-sources" });
    box.appendChild(el("div", {
        class: "nca-memory-sources-title",
        text: t("chat.memory_sources_title", { n: items.length }),
    }));
    items.forEach((item) => {
        const row = el("div", { class: "nca-memory-source-item" });
        const tag = 来源类型(item.kind);
        if (tag) row.appendChild(el("span", { class: "nca-memory-source-tag", text: tag }));
        const title = item.title || "";
        const summary = item.summary || "";
        let text = title || summary;
        if (title && summary && summary !== title) {
            text = title === tag ? summary : `${title}：${summary}`;
        }
        row.appendChild(el("span", {
            class: "nca-memory-source-text",
            text,
            title: text,
        }));
        box.appendChild(row);
    });
    container.appendChild(box);
}
