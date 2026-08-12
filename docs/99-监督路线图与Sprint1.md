# 99 · 监督路线图（外部监督者管理）

> 由监督者（Codex 线程）维护，驱动 Antigravity 开发 pi-a 至对标 WorkBuddy/Codex/ZCode。
> 每次 Sprint 任务由监督者在会话中下发；本文档为长期路线图参考。

## 对标基线
- WorkBuddy：Sidecar + ACP/MCP + 多会话 + 记忆 + 技能 + IM 桥（已逆向）
- Codex：Plan/Execute 模式、文件/终端/测试闭环、git 集成、子代理、AGENTS.md、MCP、审批
- ZCode v3.4.2：Terminal/Agent/Plan/Git/Browser/MCP/Skill/Workflow

## 里程碑
- M1（Sprint 1）P0 前端 UI/链路闭环（见下）
- M2 对标 Codex 体验：Plan 闭环、git 工具、插话 steer、AGENTS.md 注入、子代理 UX
- M3 对标系统能力：file_watch 触发器、向量 RAG、Deep Link、自动更新、IM 通知
- M4 回归、打包、发布

## Sprint 1 任务清单（P0）
1. 对话导出 UI —— 后端 GET /api/conv/:id/export 已有，前端加顶栏导出菜单（MD/TXT/JSON）
2. 会话分叉 UI —— 后端 POST /api/conv/:id/fork 已有，前端消息上加分叉入口
3. Diff 数据链路 —— DiffReviewWidget 已写，缺 addFileDiff 调用方与 SSE diff 事件处理
4. ArtifactPanel 入口 —— 组件完整但 showArtifacts 无入口，补侧栏/顶栏按钮
5. DocPreview/SlideDeck 真实数据 —— 对接已有 GET /api/preview，替换静态示例
6. Composer 占位控件清理 —— 附件/麦克风/Max 开关：实现或移除，不留无效控件

## 验收
每个任务：实现 → deno check / npm run build / oxlint 全绿 → dev 冒烟 → 监督者审查 → 看板打勾。

---

## Sprint 2 任务清单（M2 · 对标 Codex 编码 Agent 体验）
1. git 工具集成：git_status/git_diff/git_log（只读）+ git_commit（写操作走权限确认）；限会话工作目录
2. Plan 模式闭环：计划卡片展示 + 「批准并执行」→ 自动切 craft 继续
3. 插话 steer：POST /api/steer 路由 + busy 时 Composer 插话模式（provider.ts steer 已有实现待接线）
4. AGENTS.md 项目指令注入：绑定目录存在 AGENTS.md 时读入系统提示
5. 子代理可视化：ArtifactPanel 状态 tab 运行中进度 + 完成后查看会话
6. 消息级撤销（undo）：assistant 消息「撤销到此处」→ 快照回滚 + 确认弹窗（file-snapshots API 已有）

---

## Sprint 3 任务清单（M3 · 对标 WorkBuddy/ZCode 系统能力）
1. file_watch 自动化触发器：scheduler 增加目录/文件监听（轮询 mtime + glob），触发后执行动作并落库
2. 向量 RAG：配置的 OpenAI 兼容 provider /embeddings 生成向量（SQLite 存储 + 余弦检索），embedding 不可用时回退现有关键词 TF-IDF
3. Deep Link：pi-a:// 自定义协议注册（Info.plist CFBundleURLTypes）+ 启动参数解析 + 深链动作（新建/打开会话、打开设置）
4. 自动更新：GitHub Releases（hfyydd/pi-a）版本检查 + 下载 + 提示重启安装；仅检查不发布
5. 自动化通知：运行完成 webhook（自定义 URL POST）+ Pi-a 微信小程序推送补齐（后端实现，前端配置入口已有）
