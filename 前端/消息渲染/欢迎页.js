// ═══════════════════════════════════════════════════════════════
// 消息渲染/欢迎页.js — 欢迎页与快捷操作
// NodeCraft AI — Luxury Terminal / Neo-Noir Hacker
// 从 消息渲染器.js 拆分：无消息状态耦合的独立视图
// ═══════════════════════════════════════════════════════════════

import { el, LOGO_SVG, NCA_STORAGE_KEYS, Toast } from "../工具函数.js";
import { t } from "../i18n.js";
import { 图标 } from "../图标.js";
import { 请求 } from "../交互与状态.js";

export function 渲染欢迎页(container, refs) {
    container.innerHTML = "";
    const welcome = el("div", { class: "nca-welcome" }, [
        el("div", { class: "nca-welcome-icon", html: LOGO_SVG }),
        el("h3", { text: t("brand.name") }),
        el("p", { text: t("chat.welcome_subtitle") }),
        el("div", { class: "nca-quick-actions" }, [
            // 新建项目走「从模板创建」：新手先挑入口类型（节点/侧边栏/菜单/状态栏），比空目录更容易上手
            创建快捷操作("plus", t("chat.qa_new_project"), () => {
                if (refs.显示模板市场对话框) refs.显示模板市场对话框();
            }),
            创建快捷操作("help", t("chat.qa_first_node"), () => 快捷输入(refs, t("chat.qa_first_node_prompt"))),
            创建快捷操作("book", t("chat.qa_howto"), () => 快捷输入(refs, t("chat.qa_howto_prompt"))),
            创建快捷操作("box", t("chat.qa_io_types"), () => 快捷输入(refs, t("chat.qa_io_types_prompt"))),
            创建快捷操作("image", t("chat.qa_image_loader"), () => 快捷输入(refs, t("chat.qa_image_loader_prompt"))),
            // 新手引导入口：prompt 内嵌预筛选直接触发词（规划一下/plan），可靠命中规划机制
            创建快捷操作("list", t("chat.qa_planning"), () => 快捷输入(refs, t("chat.qa_planning_prompt"))),
            // 常用工作流技能（按需加载知识库「专项/技能」片段）
            创建快捷操作("book", t("chat.qa_understand"), () => 快捷输入(refs, t("chat.qa_understand_prompt"))),
            创建快捷操作("zap", t("chat.qa_fix_error"), () => 快捷输入(refs, t("chat.qa_fix_error_prompt"))),
            创建快捷操作("check", t("chat.qa_test_docs"), () => 快捷输入(refs, t("chat.qa_test_docs_prompt"))),
            创建快捷操作("shield", t("chat.qa_release_check"), () => 快捷输入(refs, t("chat.qa_release_check_prompt"))),
            创建快捷操作("pencil", t("chat.qa_feedback"), () => 快捷输入(refs, t("chat.qa_feedback_prompt"))),
            创建快捷操作("gear", t("chat.qa_init_rules"), () => 初始化项目规则()),
        ]),
    ]);
    container.appendChild(welcome);
}

function 创建快捷操作(iconName, label, onClick) {
    const btn = el("button", { class: "nca-quick-action" }, [
        el("span", { class: "qa-icon", html: 图标(iconName, 16) }),
        el("span", { text: label }),
    ]);
    btn.addEventListener("click", onClick);
    return btn;
}

function 快捷输入(refs, text) {
    refs.输入框.value = text;
    refs.输入框.dispatchEvent(new Event("input"));
    refs.输入框.focus();
}

async function 初始化项目规则() {
    const plugin = localStorage.getItem(NCA_STORAGE_KEYS.plugin);
    if (!plugin) {
        Toast.warning(t("chat.qa_init_rules_no_plugin"));
        return;
    }
    try {
        const lang = localStorage.getItem("NodeCraftAI_language") || "zh-CN";
        const res = await 请求("POST", "/init-project-rules", { plugin_name: plugin, language: lang });
        if (res && res.exists) {
            Toast.info(res.message || t("chat.qa_init_rules_exists"));
        } else if (res && res.success) {
            Toast.success(res.message || t("chat.qa_init_rules_done"));
        } else {
            Toast.error((res && res.message) || t("chat.qa_init_rules_fail"));
        }
    } catch (e) {
        Toast.error(e.message || t("chat.qa_init_rules_fail"));
    }
}
