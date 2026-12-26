// ═══════════════════════════════════════════════════════════════
// 思考强度选择器.js — 模型切换栏的思考强度下拉框（会话视图与各面板共用）
// NodeCraft AI — Luxury Terminal / Neo-Noir Hacker
// ═══════════════════════════════════════════════════════════════

import { el } from "./工具函数.js";
import { t } from "./i18n.js";
import {
    状态,
    当前思考强度, 思考强度选项, 设置思考强度,
} from "./交互与状态.js";

function 强度文案(值) {
    return 值 === "none" ? t("model.thinking_none")
        : 值 === "low" ? t("model.thinking_low")
            : 值 === "medium" ? t("model.thinking_medium")
                : 值 === "high" ? t("model.thinking_high")
                    : 值 === "max" ? t("model.thinking_max")
                        : t("model.thinking_default");
}

export function 创建思考强度选择器() {
    const 选择器 = el("select", {
        class: "nca-model-select nca-thinking-select",
        title: t("model.thinking_title"),
    });

    function 刷新() {
        const 支持 = 状态.模型来源 === "api";
        选择器.style.display = 支持 ? "" : "none";
        if (!支持) return;
        const 值 = 当前思考强度(状态.设置.model_name);
        选择器.innerHTML = "";
        for (const 档位 of 思考强度选项(状态.设置.model_name)) {
            const 选项 = el("option", {
                value: 档位,
                text: `${t("model.thinking")}: ${强度文案(档位)}`,
            });
            if (档位 === 值) 选项.selected = true;
            选择器.appendChild(选项);
        }
        选择器.classList.toggle("active", 值 !== "");
    }

    选择器.addEventListener("change", async () => {
        if (选择器.disabled) return;
        选择器.disabled = true;
        try { await 设置思考强度(状态.设置.model_name, 选择器.value); } finally { 选择器.disabled = false; }
        刷新();
    });

    return { 节点: [选择器], 刷新 };
}
