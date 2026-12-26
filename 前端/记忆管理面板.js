// ═══════════════════════════════════════════════════════════════
// 记忆管理面板.js — 设置面板「记忆管理」Tab：全局要求文件编辑
// 全局要求存放在 数据/记忆/全局要求.md，一行一条，可直接用编辑器修改
// 版式与设置面板其它页签一致：nca-form-section / nca-form-label / nca-field
// ═══════════════════════════════════════════════════════════════

import { el, Toast } from "./工具函数.js";
import { t } from "./i18n.js";
import { 请求 } from "./交互与状态.js";

const 帮助文字样式 = "font-size: 11px; color: var(--nca-fg-dim, #888); margin-top: 6px; line-height: 1.6;";

export function 创建记忆管理面板() {
    const 文本域 = el("textarea", {
        rows: "10",
        placeholder: t("settings.memory_placeholder"),
        spellcheck: "false",
    });
    const 计数 = el("span", { class: "nca-memory-count" });
    const 保存按钮 = el("button", {
        class: "nca-btn nca-btn-sm",
        type: "button",
        text: t("settings.memory_save"),
    });
    const 清空按钮 = el("button", {
        class: "nca-btn nca-btn-sm nca-btn-ghost",
        type: "button",
        text: t("settings.memory_clear"),
    });
    const 状态行 = el("div", { class: "nca-memory-status" });
    const 操作行 = el("div", { class: "nca-memory-actions" }, [保存按钮, 清空按钮, 计数]);

    const 全局说明 = el("div", { class: "nca-help-text", text: t("settings.memory_global_desc") });
    全局说明.style.cssText = 帮助文字样式;
    const 文件提示 = el("div", { class: "nca-help-text", text: t("settings.memory_file_hint") });
    文件提示.style.cssText = 帮助文字样式;
    const 项目说明 = el("div", { class: "nca-help-text", text: t("settings.memory_project_hint") });
    项目说明.style.cssText = 帮助文字样式;

    const 全局区块 = el("div", { class: "nca-form-section" }, [
        el("div", { class: "nca-form-label", text: t("settings.memory_section") }),
        el("div", { class: "nca-field" }, [
            el("label", { text: t("settings.memory_editor_label") }),
            文本域,
            全局说明,
        ]),
        操作行,
        状态行,
        文件提示,
    ]);
    const 项目区块 = el("div", { class: "nca-form-section" }, [
        el("div", { class: "nca-form-label", text: t("settings.memory_project_title") }),
        项目说明,
    ]);

    const root = el("div", {}, [全局区块, 项目区块]);

    let 加载中 = false;
    let 保存中 = false;
    let 已加载 = false;
    let 最大字符数 = 0;  // 由后端 GET /memories 返回（与 MAX_FILE_CHARS 单一来源）

    function 更新忙碌状态() {
        const 忙碌中 = 加载中 || 保存中;
        保存按钮.disabled = 忙碌中 || !已加载;
        清空按钮.disabled = 忙碌中 || !已加载;
        文本域.disabled = 忙碌中 || !已加载;
    }

    function 更新计数() {
        const used = 文本域.value.length;
        const max = 最大字符数 > 0 ? 最大字符数 : "—";
        计数.textContent = t("settings.memory_char_count", { used, max });
        计数.style.color = 最大字符数 > 0 && used > 最大字符数 ? "var(--nca-error)" : "";
    }

    function 设状态(text, isError = false) {
        状态行.textContent = text || "";
        状态行.style.color = isError ? "var(--nca-error)" : "";
    }

    async function 刷新() {
        if (已加载 || 加载中 || 保存中) return;
        加载中 = true;
        更新忙碌状态();
        try {
            const res = await 请求("GET", "/memories");
            if (!res?.success) throw new Error(res?.message || res?.error || t("settings.memory_load_fail"));
            最大字符数 = Number(res.data?.max_chars) || 0;
            文本域.value = res.data?.content || "";
            更新计数();
            设状态("");
            已加载 = true;
        } catch (e) {
            设状态(e.message || t("settings.memory_load_fail"), true);
        } finally {
            加载中 = false;
            更新忙碌状态();
        }
    }

    async function 保存内容(content, okMessage) {
        if (保存中) return;
        保存中 = true;
        更新忙碌状态();
        try {
            const res = await 请求("PUT", "/memories", { content });
            if (!res?.success) throw new Error(res?.message || res?.error || t("settings.memory_save_fail"));
            文本域.value = res.data?.content || "";
            更新计数();
            设状态("");
            Toast.show(okMessage || t("settings.memory_saved"), "success");
        } catch (e) {
            Toast.show(t("settings.memory_save_fail_msg", { error: e.message || e }), "error");
        } finally {
            保存中 = false;
            更新忙碌状态();
        }
    }

    文本域.addEventListener("input", 更新计数);

    保存按钮.addEventListener("click", () => 保存内容(文本域.value));

    清空按钮.addEventListener("click", async () => {
        if (!文本域.value.trim()) return;
        if (!confirm(t("settings.memory_confirm_clear"))) return;
        await 保存内容("", t("settings.memory_cleared"));
    });

    更新忙碌状态();
    return { element: root, 刷新 };
}
