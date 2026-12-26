// ═══════════════════════════════════════════════════════════════
// 设置面板.js — 设置界面（Tab 页签：模型设置 + GitHub + 记忆）
// NodeCraft AI — Luxury Terminal / Neo-Noir Hacker
// ═══════════════════════════════════════════════════════════════

import { el, Toast, _转义HTML, 注册弹窗关闭, 管理弹窗焦点 } from "./工具函数.js";
import {
    状态, 加载设置, 保存设置, 模型默认MaxTokens, 模型MaxTokens上限,
} from "./交互与状态.js";
import { t } from "./i18n.js";
import { 显示文件夹浏览器 } from "./文件夹浏览器.js";
import { 创建记忆管理面板 } from "./记忆管理面板.js";

// 格式化下载数
function _formatCount(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return String(n);
}

// 文件夹浏览器已提取至 ./文件夹浏览器.js

// ═══════════════════════════════════════════════════════════════
// 设置面板（右侧滑入）
// ═══════════════════════════════════════════════════════════════

export async function 显示设置面板(rootContainer, 更新状态栏Fn) {
    await 加载设置();
    const s = 状态.设置;

    const overlay = el("div", { class: "nca-overlay" });
    const panel = el("div", { class: "nca-panel" });

    // Header
    const closeBtn = el("button", { class: "nca-icon-btn", text: "✕" });
    closeBtn.addEventListener("click", () => overlay.remove());

    panel.appendChild(el("div", { class: "nca-panel-header" }, [
        el("h3", { text: t("settings.title") }),
        closeBtn,
    ]));

    // 页签导航栏
    const tabNav = el("div", { class: "nca-tab-nav" });
    const tabDefs = [
        { id: "nca-settings-model", label: t("settings.tab.model") },
        { id: "nca-settings-github", label: t("settings.tab.github") },
        { id: "nca-settings-memory", label: t("settings.tab.memory") },
    ];
    let _panelAbortController = null;
    let 记忆面板 = null;
    let saveBar = null;
    const tabButtons = [];
    tabDefs.forEach((def, idx) => {
        const btn = el("button", { class: `nca-tab-btn${idx === 0 ? " active" : ""}`, text: def.label });
        btn.addEventListener("click", () => {
            panel.querySelectorAll('.nca-tab-content').forEach(el => {
                el.style.display = 'none';
            });
            panel.querySelector('#' + def.id).style.display = 'block';
            tabButtons.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            // 记忆 Tab 激活时加载记忆数据
            if (def.id === 'nca-settings-memory') {
                panel.scrollTop = 0;
                记忆面板?.刷新();
            }
            if (saveBar) saveBar.style.display = def.id === 'nca-settings-memory' ? 'none' : 'flex';
        });
        tabButtons.push(btn);
        tabNav.appendChild(btn);
    });
    panel.appendChild(tabNav);

    // Body
    const body = el("div", { class: "nca-panel-body" });

    // ══════ 页签1: 模型设置 ══════
    const modelTab = el("div", { class: "nca-tab-content", id: "nca-settings-model" });
    modelTab.style.display = "block";

    const localPathInput = el("input", { type: "text", value: s.local_path || "", placeholder: "ComfyUI/models/LLM" });

    // 📂 弹出文件夹浏览器对话框（基于 browse-folder 端点，浏览器环境可用）
    const browseBtn = el("button", {
        class: "nca-btn nca-btn-sm nca-path-browse",
        text: "📂",
        title: t("settings.browse_folder"),
    });
    browseBtn.addEventListener("click", () => {
        if (browseBtn.disabled) return;
        显示文件夹浏览器(
            rootContainer,
            localPathInput.value || s.default_local_path || "",
            (选中路径) => {
                localPathInput.value = 选中路径;
                localPathInput.dispatchEvent(new Event("change", { bubbles: true }));
                Toast && Toast.show && Toast.show(t("settings.path_selected"), "success");
            }
        );
    });

    const 默认路径Btn = el("button", { class: "nca-btn nca-btn-sm nca-btn-ghost", text: t("settings.default_path") });
    默认路径Btn.addEventListener("click", () => {
        localPathInput.value = s.default_local_path || "models/LLM";
        localPathInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // 本地模型卡片内容延后到「模型来源」双卡区域统一构建（见下方 modelGrid）

    // ── 语言切换已迁移至顶部品牌栏语言按钮，此处不再提供设置项 ──

    // ══════ API 服务区域（本地 API Key 直连）══════
    const 供应商预设 = {
        openai:      { label: "OpenAI",      base_url: "https://api.openai.com/v1",             help: "https://platform.openai.com/api-keys" },
        deepseek:    { label: "DeepSeek",    base_url: "https://api.deepseek.com/v1",           help: "https://platform.deepseek.com/api_keys" },
        kimi:        { label: "Kimi 月之暗面", base_url: "https://api.moonshot.cn/v1",          help: "https://platform.kimi.com/console/api-keys" },
        modelscope:  { label: "魔搭 ModelScope", base_url: "https://api-inference.modelscope.cn/v1", help: "https://modelscope.cn/my/myaccesstoken" },
        siliconflow: { label: "硅基流动 SiliconFlow", base_url: "https://api.siliconflow.cn/v1", help: "https://cloud.siliconflow.cn/account/ak" },
        openrouter:  { label: "OpenRouter",  base_url: "https://openrouter.ai/api/v1",          help: "https://openrouter.ai/keys" },
        dashscope:   { label: "阿里云百炼 千问", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1", help: "https://bailian.console.aliyun.com/?apiKey=1#/api-key", model: "Qwen3.8-Max" },
        custom:      { label: t("settings.provider_custom"), base_url: "",                                     help: "" },
    };

    const apiProviderSelect = el("select", {
        id: "nca-api-provider",
        style: {
            padding: "6px 10px", border: "1px solid var(--nca-border)",
            background: "var(--nca-bg-primary)", color: "var(--nca-fg)",
            borderRadius: "var(--nca-radius-sm)", fontSize: "12px",
            fontFamily: "var(--nca-font-mono)", outline: "none", cursor: "pointer",
            width: "100%", boxSizing: "border-box",
        }
    });
    Object.entries(供应商预设).forEach(([key, cfg]) => {
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = cfg.label;
        apiProviderSelect.appendChild(opt);
    });
    apiProviderSelect.value = s.api_provider || "openai";

    const apiBaseUrlInput = el("input", {
        id: "nca-api-base-url",
        type: "text",
        value: s.base_url || 供应商预设[apiProviderSelect.value]?.base_url || "",
        placeholder: "https://api.openai.com/v1",
    });

    const apiKeyInput = el("input", {
        id: "nca-api-key",
        type: "password",
        value: s.api_key || "",
        placeholder: "sk-...",
    });

    const apiModelInput = el("input", {
        id: "nca-api-model",
        type: "text",
        value: s.model_name || "",
        placeholder: t("settings.api_model_placeholder"),
    });

    // 最大输出 tokens（按配置方案分开存储；留空 = 自动采用模型推荐默认值，placeholder 实时显示）
    // 仅 API 路径生效：本地模型按上下文窗口动态计算生成额度，不读此值
    const apiMaxTokensInput = el("input", {
        id: "nca-api-max-tokens",
        type: "number",
        min: "1024", max: "1048576", step: "1024",
        placeholder: "4096",
    });
    const apiMaxTokensHint = el("div", { class: "nca-help-text", text: t("settings.max_tokens_hint") });
    apiMaxTokensHint.style.cssText = "font-size: 11px; color: var(--nca-fg-dim, #888); margin-top: 4px; line-height: 1.5;";
    // placeholder 与输入上限跟随模型名变化：留空时的默认值 + 各家 API 实际允许的最大输出
    function 刷新MaxTokens默认提示() {
        const 模型名 = apiModelInput.value.trim();
        apiMaxTokensInput.placeholder = String(模型默认MaxTokens(模型名));
        // 上限同步：Kimi K3 最高 1M / DeepSeek V4 384K / GLM-5.2 128K / 其他 32768
        const 上限 = 模型MaxTokens上限(模型名);
        apiMaxTokensInput.max = String(上限);
        apiMaxTokensHint.textContent = `${t("settings.max_tokens_hint")} ${t("settings.max_tokens_cap", { n: 上限.toLocaleString() })}`;
    }
    apiModelInput.addEventListener("input", 刷新MaxTokens默认提示);

    // 供应商切换时联动填充 base_url（可手动修改）；预设带默认模型的同步填充模型名
    apiProviderSelect.addEventListener("change", () => {
        const cfg = 供应商预设[apiProviderSelect.value];
        if (cfg && apiProviderSelect.value !== "custom") {
            apiBaseUrlInput.value = cfg.base_url;
            if (cfg.model) {
                apiModelInput.value = cfg.model;
                刷新MaxTokens默认提示();
            }
        }
        更新帮助链接();
    });

    // 帮助提示区域
    const apiHelpText = el("div", { class: "nca-help-text" });
    apiHelpText.style.cssText = "font-size: 11px; color: var(--nca-fg-dim, #888); margin-top: 8px; line-height: 1.6;";
    function 更新帮助链接() {
        const cfg = 供应商预设[apiProviderSelect.value];
        if (cfg && cfg.help) {
            apiHelpText.innerHTML = t("settings.api_help", { url: cfg.help, label: cfg.label });
        } else {
            apiHelpText.innerHTML = t("settings.api_help_custom");
        }
    }
    更新帮助链接();

    // ══════ 多 API 配置方案管理（新增/删除/切换，保存时一并落盘）══════
    const 生成配置ID = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    // 工作副本：编辑期间不碰全局状态，点保存才提交
    const 配置列表 = Array.isArray(s.api_profiles) ? s.api_profiles.map((p) => ({ ...p })) : [];
    if (配置列表.length === 0) {
        配置列表.push({
            id: 生成配置ID(), name: s.model_name || t("settings.default_profile"),
            api_provider: s.api_provider || "openai", base_url: s.base_url || "",
            api_key: s.api_key || "", model_name: s.model_name || "",
            // 旧顶层值为历史默认 4096 时视为未设置，让模型推荐默认值生效
            max_tokens: (s.max_tokens && s.max_tokens !== 4096) ? s.max_tokens : null,
            reasoning_effort: s.reasoning_effort || (s.thinking_mode === "off" ? "none" : null),
        });
    }
    let 当前配置ID = 配置列表.some((p) => p.id === s.active_api_profile_id)
        ? s.active_api_profile_id : 配置列表[0].id;

    const 配置Select = el("select", {
        id: "nca-api-profile",
        style: {
            flex: "1", minWidth: "0", padding: "6px 10px", border: "1px solid var(--nca-border)",
            background: "var(--nca-bg-primary)", color: "var(--nca-fg)",
            borderRadius: "var(--nca-radius-sm)", fontSize: "12px",
            fontFamily: "var(--nca-font-mono)", outline: "none", cursor: "pointer", boxSizing: "border-box",
        }
    });
    const 新增配置Btn = el("button", { class: "nca-btn nca-btn-sm", text: t("settings.add_profile"), title: t("settings.add_profile_tip") });
    const 删除配置Btn = el("button", { class: "nca-btn nca-btn-sm", text: "🗑", title: t("settings.del_profile_tip") });
    const 配置名称Input = el("input", { type: "text", placeholder: t("settings.profile_name_placeholder") });

    function 当前配置() { return 配置列表.find((p) => p.id === 当前配置ID) || 配置列表[0]; }

    // 把四个输入框当前值暂存回当前选中的配置（切换/新增/保存前调用）
    function 暂存输入到当前配置() {
        const p = 当前配置();
        if (!p) return;
        p.api_provider = apiProviderSelect.value;
        p.base_url = apiBaseUrlInput.value.trim();
        p.api_key = apiKeyInput.value.trim();
        p.model_name = apiModelInput.value.trim();
        // 空值/非法值存 null（保存/切换时自动采用模型推荐默认值），合法值限幅到 1024~模型输出上限
        const mt = parseInt(apiMaxTokensInput.value, 10);
        p.max_tokens = Number.isFinite(mt) && mt > 0 ? Math.min(Math.max(mt, 1024), 模型MaxTokens上限(apiModelInput.value.trim())) : null;
        // 思考强度由模型切换栏下拉框调节，此处不再读写，保留配置已存值
        p.name = 配置名称Input.value.trim() || p.model_name || t("settings.unnamed_profile");
    }

    function 加载配置到输入(p) {
        配置名称Input.value = p.name || "";
        apiProviderSelect.value = 供应商预设[p.api_provider] ? p.api_provider : "custom";
        apiBaseUrlInput.value = p.base_url || "";
        apiKeyInput.value = p.api_key || "";
        apiModelInput.value = p.model_name || "";
        apiMaxTokensInput.value = p.max_tokens || "";
        刷新MaxTokens默认提示();
        更新帮助链接();
    }

    function 刷新配置下拉() {
        配置Select.innerHTML = "";
        配置列表.forEach((p) => {
            const opt = document.createElement("option");
            opt.value = p.id;
            opt.textContent = p.name || p.model_name || t("settings.unnamed_profile");
            if (p.id === 当前配置ID) opt.selected = true;
            配置Select.appendChild(opt);
        });
        删除配置Btn.disabled = 配置列表.length <= 1;
    }

    配置Select.addEventListener("change", () => {
        暂存输入到当前配置();
        当前配置ID = 配置Select.value;
        加载配置到输入(当前配置());
        刷新配置下拉();
    });
    新增配置Btn.addEventListener("click", () => {
        暂存输入到当前配置();
        const 新配置 = {
            id: 生成配置ID(), name: t("settings.profile_n", { n: 配置列表.length + 1 }), api_provider: "openai",
            base_url: 供应商预设.openai.base_url, api_key: "", model_name: "",
        };
        配置列表.push(新配置);
        当前配置ID = 新配置.id;
        加载配置到输入(新配置);
        刷新配置下拉();
        配置名称Input.focus();
    });
    删除配置Btn.addEventListener("click", () => {
        if (配置列表.length <= 1) return;
        const p = 当前配置();
        if (!confirm(t("settings.confirm_delete_profile", { name: p.name || t("settings.unnamed_profile") }))) return;
        const idx = 配置列表.findIndex((x) => x.id === 当前配置ID);
        配置列表.splice(idx, 1);
        当前配置ID = 配置列表[Math.max(0, idx - 1)].id;
        加载配置到输入(当前配置());
        刷新配置下拉();
    });
    加载配置到输入(当前配置());
    刷新配置下拉();

    // 测试连接按钮：向 {base_url}/models 发 GET
    const 测试APIBtn = el("button", { class: "nca-btn nca-btn-sm", text: t("settings.test_api") });
    测试APIBtn.addEventListener("click", async () => {
        const base = (apiBaseUrlInput.value || "").trim().replace(/\/+$/, "");
        const key = (apiKeyInput.value || "").trim();
        if (!base) {
            测试APIBtn.textContent = t("settings.need_base_url");
            测试APIBtn.style.color = "var(--nca-error)";
            setTimeout(() => { 测试APIBtn.textContent = t("settings.test_api"); 测试APIBtn.style.color = ""; }, 3000);
            return;
        }
        if (!key) {
            测试APIBtn.textContent = t("settings.need_api_key");
            测试APIBtn.style.color = "var(--nca-error)";
            setTimeout(() => { 测试APIBtn.textContent = t("settings.test_api"); 测试APIBtn.style.color = ""; }, 3000);
            return;
        }
        测试APIBtn.disabled = true;
        测试APIBtn.textContent = t("settings.testing");
        try {
            const resp = await fetch(`${base}/models`, {
                method: "GET",
                headers: { "Authorization": `Bearer ${key}` },
            });
            if (resp.ok) {
                测试APIBtn.textContent = t("settings.test_ok");
                测试APIBtn.style.color = "var(--nca-green)";
            } else {
                测试APIBtn.textContent = `✗ HTTP ${resp.status}`;
                测试APIBtn.style.color = "var(--nca-error)";
            }
        } catch (e) {
            测试APIBtn.textContent = "✗ " + t("common.network_error");
            测试APIBtn.style.color = "var(--nca-error)";
        }
        setTimeout(() => {
            测试APIBtn.disabled = false;
            测试APIBtn.textContent = t("settings.test_api");
            测试APIBtn.style.color = "";
        }, 3000);
    });

    // ══════ 模型来源：本地模型 / API 服务（横向双卡并排，窄屏自动堆叠）══════
    const 本地模型卡 = el("div", { class: "nca-model-card nca-model-card--local" }, [
        el("div", { class: "nca-model-card-head" }, [
            el("span", { class: "nca-model-card-icon", text: "🖥" }),
            el("div", { class: "nca-model-card-heading" }, [
                el("div", { class: "nca-model-card-title", text: t("settings.local_model") }),
                el("div", { class: "nca-model-card-sub", text: t("settings.local_sub") }),
            ]),
        ]),
        el("div", { class: "nca-model-card-body" }, [
            el("div", { class: "nca-field" }, [
                el("label", { text: t("settings.model_path") }),
                el("div", { class: "nca-path-row" }, [
                    localPathInput,
                    browseBtn,
                ]),
            ]),
            默认路径Btn,
        ]),
    ]);

    const API服务卡 = el("div", { class: "nca-model-card nca-model-card--api" }, [
        el("div", { class: "nca-model-card-head" }, [
            el("span", { class: "nca-model-card-icon", text: "☁" }),
            el("div", { class: "nca-model-card-heading" }, [
                el("div", { class: "nca-model-card-title", text: t("settings.api_service") }),
                el("div", { class: "nca-model-card-sub", text: t("settings.api_sub") }),
            ]),
        ]),
        el("div", { class: "nca-model-card-body" }, [
            el("div", { class: "nca-field" }, [
                el("label", { text: t("settings.profile") }),
                el("div", { style: { display: "flex", gap: "6px", alignItems: "center" } }, [配置Select, 新增配置Btn, 删除配置Btn]),
            ]),
            el("div", { class: "nca-field" }, [el("label", { text: t("settings.profile_name") }), 配置名称Input]),
            el("div", { class: "nca-field" }, [el("label", { text: t("settings.provider_preset") }), apiProviderSelect]),
            el("div", { class: "nca-field" }, [el("label", { text: "Base URL" }), apiBaseUrlInput]),
            el("div", { class: "nca-field" }, [el("label", { text: "API Key" }), apiKeyInput]),
            el("div", { class: "nca-field" }, [el("label", { text: t("settings.model_name") }), apiModelInput]),
            el("div", { class: "nca-field" }, [el("label", { text: t("settings.max_tokens") }), apiMaxTokensInput, apiMaxTokensHint]),
            测试APIBtn,
            apiHelpText,
        ]),
    ]);

    // ── 模型来源切换：与底部模型栏共享同一设置项（model_source），保存设置时提交 ──
    let 当前模型来源 = s.model_source === "local" ? "local" : "api";
    const 本地Tab按钮 = el("button", { class: "nca-btn nca-btn-sm nca-model-src-btn active", text: "\u{1F5A5} " + t("settings.local_model") });
    本地Tab按钮.dataset.target = "local";
    const APITab按钮 = el("button", { class: "nca-btn nca-btn-sm nca-model-src-btn", text: "\u2601 " + t("settings.api_service") });
    APITab按钮.dataset.target = "api";

    function 切换模型来源UI(target) {
        当前模型来源 = target === "local" ? "local" : "api";
        本地模型卡.style.display = target === "local" ? "" : "none";
        API服务卡.style.display = target === "api" ? "" : "none";
        [本地Tab按钮, APITab按钮].forEach((b) => {
            b.classList.toggle("active", b.dataset.target === target);
        });
    }
    本地Tab按钮.addEventListener("click", () => 切换模型来源UI("local"));
    APITab按钮.addEventListener("click", () => 切换模型来源UI("api"));
    切换模型来源UI(当前模型来源);

    const 模型说明 = document.createElement('p');
    模型说明.className = 'nca-model-hint';
    模型说明.textContent = t("settings.model_hint");

    modelTab.appendChild(el("div", { class: "nca-form-section" }, [
        el("div", { class: "nca-form-label", text: "⌘ " + t("settings.model_source") }),
        el("div", { class: "nca-model-src-switch" }, [本地Tab按钮, APITab按钮]),
        模型说明,
        el("div", { class: "nca-model-detail" }, [本地模型卡, API服务卡]),
    ]));

    // ══════ 模型市场区域 ══════
    const marketSection = el("div", { class: "nca-form-section" });
    marketSection.innerHTML = `
        <h4 style="color:var(--nca-accent); margin:0 0 8px 0; font-size:12px; font-family:var(--nca-font-mono);">${t("settings.market")}</h4>
        <div style="display:flex; gap:4px; margin-bottom:8px;">
            <button id="nca-market-src-hf" class="nca-btn nca-btn-xs nca-market-src-btn active" data-source="huggingface" style="font-size:11px; padding:4px 8px;">🤗 HuggingFace</button>
            <button id="nca-market-src-ms" class="nca-btn nca-btn-xs nca-market-src-btn" data-source="modelscope" style="font-size:11px; padding:4px 8px;">🔮 魔搭</button>
        </div>
        <div style="display:flex; gap:6px; margin-bottom:8px;">
            <input type="text" id="nca-model-search" placeholder="${t('settings.market_search_placeholder')}"
                   style="flex:1; padding:8px 10px; border:1px solid var(--nca-border); background:var(--nca-bg-primary); color:var(--nca-fg); border-radius:var(--nca-radius-sm); font-size:12px; font-family:var(--nca-font-mono); outline:none; box-sizing:border-box;">
            <button id="nca-model-search-btn" class="nca-btn nca-btn-sm" style="white-space:nowrap;">${t("common.search")}</button>
        </div>
        <div id="nca-model-results" style="max-height:200px; overflow-y:auto;"></div>
    `;
    modelTab.appendChild(marketSection);

    // 模型市场搜索逻辑
    setTimeout(() => {
        const searchInput = panel.querySelector('#nca-model-search');
        const searchBtn = panel.querySelector('#nca-model-search-btn');
        const resultsDiv = panel.querySelector('#nca-model-results');
        let _searchTimer = null;
        let currentSource = 'huggingface';
        _panelAbortController = new AbortController();

        // 源切换按钮逻辑
        panel.querySelectorAll('.nca-market-src-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                panel.querySelectorAll('.nca-market-src-btn').forEach(b => {
                    b.classList.remove('active');
                });
                btn.classList.add('active');
                currentSource = btn.dataset.source;
                searchInput.placeholder = currentSource === 'modelscope'
                    ? t('settings.market_search_ms')
                    : t('settings.market_search_placeholder');
                resultsDiv.innerHTML = '';
            });
        });

        const doSearch = async () => {
            const q = searchInput.value.trim();
            if (!q) { resultsDiv.innerHTML = ''; return; }
            searchBtn.disabled = true;
            searchBtn.textContent = t('common.searching');
            resultsDiv.innerHTML = `<div style="color:var(--nca-fg-muted);font-size:11px;padding:8px;">${t('settings.market_searching')}</div>`;
            try {
                const resp = await fetch(`/ai-coder/model-market/search?q=${encodeURIComponent(q)}&limit=10&source=${currentSource}`, { signal: _panelAbortController?.signal });
                if (!resultsDiv.parentNode) return;
                const json = await resp.json();
                if (!resultsDiv.parentNode) return;
                if (!resp.ok || json.success === false) {
                    resultsDiv.innerHTML = `<div style="color:var(--nca-error);font-size:11px;padding:8px;">${_转义HTML(json.error || json.message || t('settings.market_error'))}</div>`;
                    return;
                }
                if (json.success && json.data && json.data.length > 0) {
                    resultsDiv.innerHTML = json.data.map(m => `
                        <div class="nca-model-item">
                            <div style="flex:1;min-width:0;">
                                <div class="nca-model-name">${m.name}</div>
                                <div class="nca-model-meta">${m.author} · ⬇ ${_formatCount(m.downloads)} · ❤ ${m.likes}${m.size_mb ? ' · ' + m.size_mb + 'MB' : ''}</div>
                            </div>
                            <button class="nca-model-download-btn" data-model-id="${m.id}">${t('settings.market_download')}</button>
                        </div>
                    `).join('');
                    // 绑定下载按钮
                    resultsDiv.querySelectorAll('.nca-model-download-btn').forEach(btn => {
                        btn.addEventListener('click', async () => {
                            const modelId = btn.dataset.modelId;
                            btn.disabled = true;
                            btn.textContent = t('settings.market_starting');
                            try {
                                const r = await fetch('/ai-coder/model-market/download', {
                                    method: 'POST',
                                    headers: {'Content-Type': 'application/json'},
                                    body: JSON.stringify({model_id: modelId, source: currentSource})
                                });
                                const rj = await r.json();
                                if (rj.success) {
                                    btn.textContent = t('settings.market_started');
                                    btn.style.color = 'var(--nca-green)';
                                    btn.style.borderColor = 'var(--nca-green-border)';
                                } else {
                                    btn.textContent = rj.message || t('settings.market_fail');
                                    btn.style.color = 'var(--nca-error)';
                                }
                            } catch (e) {
                                btn.textContent = t('common.network_error');
                                btn.style.color = 'var(--nca-error)';
                            }
                        });
                    });
                } else {
                    resultsDiv.innerHTML = `<div style="color:var(--nca-fg-muted);font-size:11px;padding:8px;text-align:center;">${t('settings.market_no_results')}</div>`;
                }
            } catch (e) {
                if (e && e.name === 'AbortError') return;
                if (!resultsDiv.parentNode) return;
                resultsDiv.innerHTML = `<div style="color:var(--nca-error);font-size:11px;padding:8px;">${t('settings.market_error')}</div>`;
            } finally {
                if (resultsDiv.parentNode) {
                    searchBtn.disabled = false;
                    searchBtn.textContent = t('common.search');
                }
            }
        };

        // 防抖 300ms
        searchInput.addEventListener('input', () => {
            clearTimeout(_searchTimer);
            _searchTimer = setTimeout(doSearch, 300);
        });
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { clearTimeout(_searchTimer); doSearch(); }
        });
        searchBtn.addEventListener('click', () => { clearTimeout(_searchTimer); doSearch(); });
    }, 0);

    // ══════ 高级设置区域 ══════
    // 智能任务规划开关：默认开启（enable_planning 未定义时视为 true）
    const planningToggle = el("input", { type: "checkbox" });
    planningToggle.checked = s.enable_planning !== false;
    // 允许网页脚本执行开关：默认关闭（browser_eval_enabled 未定义时视为 false）
    const browserEvalToggle = el("input", { type: "checkbox" });
    browserEvalToggle.checked = s.browser_eval_enabled === true;
    // 工具调用最大轮次选择：默认25，可选 25 / 100 / 无限(-1)
    const 轮次Select = el("select", {
        style: {
            padding: "6px 10px", border: "1px solid var(--nca-border)",
            background: "var(--nca-bg-primary)", color: "var(--nca-fg)",
            borderRadius: "var(--nca-radius-sm)", fontSize: "12px",
            fontFamily: "var(--nca-font-mono)", outline: "none", cursor: "pointer",
        }
    });
    [
        { v: "25", label: t("settings.rounds_recommended") },
        { v: "100", label: "100" },
        { v: "-1", label: t("settings.rounds_unlimited") },
    ].forEach(o => {
        const opt = document.createElement("option");
        opt.value = o.v;
        opt.textContent = o.label;
        轮次Select.appendChild(opt);
    });
    轮次Select.value = String(s.max_tool_rounds != null ? s.max_tool_rounds : 25);
    if (!["25", "100", "-1"].includes(轮次Select.value)) 轮次Select.value = "25";
    modelTab.appendChild(el("div", { class: "nca-form-section" }, [
        el("div", { class: "nca-form-label", text: t("settings.advanced") }),
        el("label", {
            style: {
                display: "flex", alignItems: "center", justifyContent: "space-between",
                gap: "12px", cursor: "pointer", padding: "4px 0",
            }
        }, [
            el("div", { style: { flex: "1", minWidth: "0" } }, [
                el("div", { text: t("settings.planning"), style: { fontSize: "12px", color: "var(--nca-fg)" } }),
                el("div", {
                    text: t("settings.planning_desc"),
                    style: { fontSize: "11px", color: "var(--nca-fg-dim)", marginTop: "2px", lineHeight: "1.5" }
                }),
            ]),
            planningToggle,
        ]),
        el("label", {
            style: {
                display: "flex", alignItems: "center", justifyContent: "space-between",
                gap: "12px", cursor: "pointer", padding: "4px 0",
            }
        }, [
            el("div", { style: { flex: "1", minWidth: "0" } }, [
                el("div", { text: t("settings.browser_eval"), style: { fontSize: "12px", color: "var(--nca-fg)" } }),
                el("div", {
                    text: t("settings.browser_eval_desc"),
                    style: { fontSize: "11px", color: "var(--nca-fg-dim)", marginTop: "2px", lineHeight: "1.5" }
                }),
            ]),
            browserEvalToggle,
        ]),
        el("label", {
            style: {
                display: "flex", alignItems: "center", justifyContent: "space-between",
                gap: "12px", cursor: "pointer", padding: "4px 0",
            }
        }, [
            el("div", { style: { flex: "1", minWidth: "0" } }, [
                el("div", { text: t("settings.max_rounds"), style: { fontSize: "12px", color: "var(--nca-fg)" } }),
                el("div", {
                    text: t("settings.max_rounds_desc"),
                    style: { fontSize: "11px", color: "var(--nca-fg-dim)", marginTop: "2px", lineHeight: "1.5" }
                }),
            ]),
            轮次Select,
        ]),
    ]));

    body.appendChild(modelTab);

    // ══════ 页签2: GitHub ══════
    const githubTab = el("div", { class: "nca-tab-content", id: "nca-settings-github" });
    githubTab.style.display = "none";

    const githubTokenInput = el("input", { type: "password", value: s.github_token || "", placeholder: t("settings.github_token_placeholder") });
    const githubUserInput = el("input", { type: "text", value: s.github_username || "", placeholder: "your-username" });

    const publicRadio = el("input", { type: "radio", name: "github_visibility", value: "public" });
    if ((s.github_visibility || "public") === "public") publicRadio.checked = true;
    const privateRadio = el("input", { type: "radio", name: "github_visibility", value: "private" });
    if (s.github_visibility === "private") privateRadio.checked = true;

    const testConnBtn = el("button", { class: "nca-btn nca-btn-sm", text: t("settings.test_api") });
    testConnBtn.addEventListener("click", async () => {
        testConnBtn.disabled = true;
        testConnBtn.textContent = t("settings.testing");
        try {
            const resp = await fetch("/ai-coder/github-test-connection", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    token: githubTokenInput.value.trim(),
                    username: githubUserInput.value.trim(),
                }),
            });
            const data = await resp.json();
            if (data.valid) {
                testConnBtn.textContent = t("settings.test_ok");
                testConnBtn.style.color = "var(--nca-green)";
            } else {
                testConnBtn.textContent = "✗ " + (data.message || t("settings.test_fail"));
                testConnBtn.style.color = "var(--nca-error)";
            }
        } catch (e) {
            testConnBtn.textContent = "✗ " + t("common.network_error");
            testConnBtn.style.color = "var(--nca-error)";
        }
        setTimeout(() => {
            testConnBtn.disabled = false;
            testConnBtn.textContent = t("settings.test_api");
            testConnBtn.style.color = "";
        }, 3000);
    });

    const helpText = el("div", { class: "nca-help-text" });
    helpText.innerHTML = t("settings.github_token_help");
    helpText.style.cssText = "font-size: 11px; color: var(--nca-fg-dim); margin-top: 8px; line-height: 1.6;";

    // Token 输入框下方的详细引导
    const tokenHint = el("div", { class: "nca-help-text" });
    tokenHint.innerHTML = t("settings.github_token_hint");
    tokenHint.style.cssText = "font-size: 11px; color: var(--nca-fg-dim, #888); margin-top: 6px; line-height: 1.6;";

    // GitHub 设置区域底部的功能说明
    const featureHint = el("div", { class: "nca-help-text" });
    featureHint.innerHTML = t("settings.github_feature_hint");
    featureHint.style.cssText = "font-size: 11px; color: var(--nca-fg-dim, #888); margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--nca-border, rgba(255,255,255,0.08)); line-height: 1.6;";

    githubTab.appendChild(el("div", { class: "nca-form-section" }, [
        el("div", { class: "nca-form-label", text: t("settings.github_section") }),
        el("div", { class: "nca-field" }, [el("label", { text: "Personal Access Token" }), githubTokenInput, tokenHint]),
        el("div", { class: "nca-field" }, [el("label", { text: t("settings.github_username") }), githubUserInput]),
        el("div", { class: "nca-field" }, [
            el("label", { text: t("settings.github_visibility") }),
            el("div", { class: "nca-radio-options" }, [
                el("label", { class: "nca-radio-option" }, [publicRadio, el("span", { text: t("settings.github_public") })]),
                el("label", { class: "nca-radio-option" }, [privateRadio, el("span", { text: t("settings.github_private") })]),
            ]),
        ]),
        testConnBtn,
        helpText,
        featureHint,
    ]));

    body.appendChild(githubTab);

    // ══════ 页签3: 记忆管理 ══════
    const memoryTab = el("div", { class: "nca-tab-content", id: "nca-settings-memory" });
    memoryTab.style.display = "none";
    记忆面板 = 创建记忆管理面板();
    memoryTab.appendChild(记忆面板.element);
    body.appendChild(memoryTab);

    // 保存按钮 + 状态指示
    const saveBtn = el("button", { class: "nca-btn nca-btn-primary", text: t("settings.save") });
    const saveStatus = el("span", { style: { fontSize: "12px", marginLeft: "8px", transition: "opacity 0.3s" } });
    saveBtn.addEventListener("click", async () => {
        saveBtn.textContent = t("common.saving");
        saveBtn.disabled = true;
        saveBtn.classList.add("nca-btn-loading");
        saveStatus.textContent = t("common.saving");
        saveStatus.style.color = "var(--nca-fg-dim)";
        saveStatus.style.opacity = "1";
        // 把表单输入暂存回当前配置，设置面板中选中的配置即为激活配置
        暂存输入到当前配置();
        const 激活配置 = 当前配置();
        const success = await 保存设置({
            model_source: 当前模型来源,
            local_path: localPathInput.value,
            api_profiles: 配置列表,
            active_api_profile_id: 激活配置.id,
            api_provider: 激活配置.api_provider,
            base_url: 激活配置.base_url,
            api_key: 激活配置.api_key,
            model_name: 激活配置.model_name,
            max_tokens: 激活配置.max_tokens || 模型默认MaxTokens(激活配置.model_name),
            reasoning_effort: 激活配置.reasoning_effort || (激活配置.thinking_mode === "off" ? "none" : ""),
            thinking_mode: "",
            github_token: githubTokenInput.value.trim(),
            github_username: githubUserInput.value.trim(),
            github_visibility: panel.querySelector('input[name="github_visibility"]:checked')?.value || "public",
            enable_planning: planningToggle.checked,
            browser_eval_enabled: browserEvalToggle.checked,
            max_tool_rounds: parseInt(轮次Select.value, 10),
        });
        if (success) {
            saveStatus.textContent = t("settings.saved_short");
            saveStatus.style.color = "var(--nca-accent)";
            setTimeout(() => { saveStatus.style.opacity = "0"; }, 2000);
            Toast.success(t("settings.saved"));
            saveBtn.classList.remove("nca-btn-loading");
            overlay.remove();
            if (更新状态栏Fn) 更新状态栏Fn(t("common.ready"));
        } else {
            saveStatus.textContent = t("settings.save_fail");
            saveStatus.style.color = "var(--nca-error)";
            saveBtn.textContent = t("common.retry");
            saveBtn.disabled = false;
            saveBtn.classList.remove("nca-btn-loading");
        }
    });
    saveBar = el("div", { class: "nca-settings-savebar", style: { display: "flex", alignItems: "center" } }, [saveBtn, saveStatus]);
    body.appendChild(saveBar);

    panel.appendChild(body);
    overlay.appendChild(panel);
    overlay.addEventListener("click", (e) => {
        if (e.target === overlay) {
            if (_panelAbortController) { try { _panelAbortController.abort(); } catch (_) {} _panelAbortController = null; }
            overlay.remove();
        }
    });
    // 关闭按钮也需清理未完成的 fetch
    closeBtn.addEventListener("click", () => {
        if (_panelAbortController) { try { _panelAbortController.abort(); } catch (_) {} _panelAbortController = null; }
    }, { once: true });
    rootContainer.appendChild(overlay);
    const 关闭设置面板 = () => {
        if (_panelAbortController) { try { _panelAbortController.abort(); } catch (_) {} _panelAbortController = null; }
        overlay.remove();
    };
    注册弹窗关闭(overlay, 关闭设置面板);
    管理弹窗焦点(overlay, panel);
}

