// ═══════════════════════════════════════════════════════════════
// 侧边栏入口.js — ComfyUI 扩展注册唯一入口
// 业务模块全部经 /nodecraft/ 静态路由按需加载
// ═══════════════════════════════════════════════════════════════

import { app } from "../../scripts/app.js";
import { t } from "/nodecraft/i18n.js";

window.__NCA_BUILD = "r11-20260809-1500";
console.log("[NodeCraft] build", window.__NCA_BUILD);

let _渲染模块Promise = null;
function _加载渲染模块() {
    if (!_渲染模块Promise) {
        _渲染模块Promise = import("/nodecraft/会话视图管理器.js")
            .catch((e) => { _渲染模块Promise = null; throw e; });
    }
    return _渲染模块Promise;
}

app.registerExtension({
    name: "com.nodecraft.ai",
    async setup() {
        // 旧数据迁移保持 setup 时机触发，动态导入不进入首屏关键路径
        import("/nodecraft/存储引擎.js").then((m) => m.迁移旧数据()).catch(() => {});
        // 页面操控桥：安装控制台捕获钩子，供智能体 browser_* 工具读取页面状态
        import("/nodecraft/网页操控.js").then((m) => m.启动网页操控()).catch(() => {});
        app.extensionManager.registerSidebarTab({
            id: "nodecraft-ai-sidebar",
            order: 10,
            icon: "pi pi-code",
            title: t("brand.name"),
            tooltip: t("brand.tooltip"),
            type: "custom",
            render: (container) => {
                _加载渲染模块()
                    .then((m) => m.renderSidebarUI(container))
                    .catch((e) => {
                        console.error("[NodeCraft] 模块加载失败", e);
                        container.textContent = "NodeCraft AI 加载失败，请刷新页面重试";
                    });
            },
        });
    },
});

// ── 侧边栏 Tab 排序规则（各插件入口文件内嵌同一段代码，全局标记保证只执行一次） ──
// 规则：registerSidebarTab 声明 order 数字，小的排前面；未声明的（含官方 Tab）一律不动
// 实现：每秒轮询一次（最长 30 秒），等声明 order 的 Tab 集合连续两轮稳定后重排，兼容插件多时的慢加载
if (!window.__comfySidebarTabSorterInstalled) {
    window.__comfySidebarTabSorterInstalled = true;
    console.debug("[侧边栏排序] 规则已安装，开始轮询等待各插件 Tab 注册…");
    let 上次指纹 = null;
    let 已耗时 = 0;
    const 轮询间隔 = 1000;
    const 定时器 = setInterval(() => {
        已耗时 += 轮询间隔;
        if (已耗时 > 30000) {
            clearInterval(定时器);
            console.debug("[侧边栏排序] 轮询结束（30秒）");
            return;
        }
        const 管理器 = app.extensionManager;
        if (!管理器?.getSidebarTabs || !管理器.unregisterSidebarTab || !管理器.registerSidebarTab) return;
        const 全部 = 管理器.getSidebarTabs();
        if (!Array.isArray(全部)) return;
        const 参与者 = 全部.filter((t) => typeof t?.order === "number");
        // 集合有变化说明还有插件在陆续注册，等下一轮稳定后再排
        const 指纹 = 参与者.map((t) => t.id).sort().join();
        if (指纹 !== 上次指纹) {
            上次指纹 = 指纹;
            return;
        }
        if (参与者.length < 2) return;
        // 若用户已点开某个参与排序的 Tab，本轮跳过，避免注销激活面板
        const 状态 = 管理器.sidebarTab?.value ?? 管理器.sidebarTab;
        if (状态?.activeSidebarTabId && 参与者.some((t) => t.id === 状态.activeSidebarTabId)) return;
        const 排序后 = [...参与者].sort((a, b) => a.order - b.order || String(a.id).localeCompare(String(b.id)));
        const 已有序 = 参与者.map((t) => t.id).join() === 排序后.map((t) => t.id).join()
            && 全部.slice(-参与者.length).every((t) => typeof t?.order === "number");
        if (已有序) return;
        for (const t of 排序后) 管理器.unregisterSidebarTab(t.id);
        for (const t of 排序后) 管理器.registerSidebarTab(t);
        console.debug("[侧边栏排序] 已按 order 固定 Tab 顺序:", 排序后.map((t) => `${t.id}(${t.order})`));
    }, 轮询间隔);
}
