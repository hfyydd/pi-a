# Pi-a Desktop Harness Agent 设计

**日期：** 2026-08-10

**状态：** 已确认

**产品方向：** Local-first Desktop Agent

**架构方向：** 进程内 Shared Harness Kernel，保留未来独立 sidecar 与 Coding Profile 的稳定边界

**首个 Profile：** Desktop / Knowledge & Document

---

## 1. 决策摘要

Pi-a 的目标不是继续扩张为“带很多工具的聊天框”，而是成为一个能够可靠完成桌面知识工作、让用户看得见执行过程、能审批副作用、能从中断恢复，并能证明交付结果正确的本地优先 Harness Agent。

首个完整闭环聚焦：

> 工作区资料 → 可选网络研究 → 证据与上下文 → 结构化计划 → 用户审批 → DOCX → 预览/修改/版本 → PDF → 结果评估

架构采用渐进式方案：

1. 保留现有 Deno 主进程、React UI、LocalPiProvider、SQLite、文档工具和领域存储。
2. 在同一进程内增加 transport-neutral 的 Harness Kernel。
3. 所有新执行都经由 Run、Step、ToolBroker、Policy、Gate、Event、Artifact、Evaluation、Recovery 等显式边界。
4. 旧 `/api/prompt`、内存事件队列、原始文件路径 API 暂时作为兼容门面，随后删除。
5. Sidecar 默认关闭；只有内核协议稳定后，才允许用认证的 Unix Domain Socket 和最小权限重新启用。

这里的 “shared” 不代表现在拆微服务。它表示 Desktop Profile 与未来 Coding Profile 共享同一套运行、策略、事件、恢复、评估和工件协议，避免未来出现两套互不兼容的 Agent 控制平面。

---

## 2. 产品边界

### 2.1 v1 必须解决

- 用户可从一个对话创建一个持久化 Run。
- Run 可以形成结构化计划，并在有副作用前等待用户批准。
- 本地文件、附件、网页、记忆和检索结果以带来源、信任等级和外发策略的 Context Segment 进入模型。
- 工具调用统一经过 ToolBroker，不允许模型或 Provider 旁路执行副作用。
- 用户能看到运行状态、步骤、来源、工件、修改、权限授予、评估和恢复建议。
- 网络中断、应用退出或未知工具结果不会让 Run 静默丢失或重复执行高风险副作用。
- 系统使用确定性 Evaluator 判断交付是否满足任务要求，而不是依赖模型自报“完成”。
- DOCX/PDF 是登记在 Artifact Registry 中的工件，而不是从聊天文本中猜出的文件路径。

### 2.2 v1 明确不做

- 不把通用 shell、桌面控制、浏览器自动化、任意 MCP 服务器设为默认能力。
- 不在首版实现完整 Coding Profile。
- 不把 Harness Kernel 立即拆成网络服务。
- 不允许后台自动化继承交互会话的宽泛权限。
- 不默认把本地文档发往远程 embedding 服务。
- 不依赖模型输出格式来维持业务状态。

### 2.3 后续扩展

- Coding Profile：复用 Run/Step/Policy/Gate/Event/Evaluation，增加代码工作区、补丁、测试、Git 等 capability。
- Browser/Desktop Profile：在截图、坐标、窗口和输入动作具备明确策略与恢复语义后再启用。
- 外部 Harness Runtime：内核协议稳定后，可迁移到认证的本地 IPC，不改变领域模型与前端 API。

---

## 3. 核心对象与职责

### 3.1 Conversation、Run 与 Step

- **Conversation** 是用户体验容器，承载消息、多个 Run、分支和展示状态。
- **Run** 是一次可持久化、可恢复、可评估的执行。
- **Step** 是 Run 中最小的可调度、可观察、可重试单元。
- Run 进入终态后不可原地复活；继续执行时创建带 `parent_run_id` 的 Child Run。

所有入口最终都必须创建 Run：

- 聊天提交；
- 工件修改；
- 自动化触发；
- 文件监听触发；
- 恢复或 fork；
- 未来 Coding/Browser Profile。

### 3.2 Harness Kernel 模块

| 模块 | 单一职责 |
| --- | --- |
| `RunManager` | 创建 Run、驱动状态机、调度 Step、终止与派生 Child Run |
| `ExecutionStore` | 在事务中持久化 Run/Step/Invocation/Gate/Evaluation/Checkpoint |
| `EventStore` | 追加不可变事件并提供游标读取/实时订阅 |
| `ContextAssembler` | 规范化来源、信任、指令权威、敏感度、外发和引用 |
| `ModelRouter` | 根据 Profile、模型能力与外发策略选择模型适配器 |
| `PiAgentAdapter` | 将现有 LocalPiProvider/pi-agent 事件翻译为 Harness 协议 |
| `ToolBroker` | 工具目录、参数校验、策略检查、尝试记录、调用和结果归一化 |
| `PolicyEngine` | 对 capability、资源和 effect 产生可解释决定 |
| `ApprovalBroker` | 创建 Gate、校验单次令牌和用户答复、生成窄范围 Grant |
| `SecretBroker` | 用不透明 handle 解析 secret，阻止 secret 进入模型与持久层 |
| `ArtifactRegistry` | 工件、版本、关系、预览和导出登记 |
| `EvaluationRunner` | 运行确定性检查并计算 Run 终态 |
| `RecoveryManager` | 识别可安全恢复点、未知副作用和人工协调路径 |

### 3.3 端口与适配器

Harness Kernel 只依赖接口：

- `ExecutionStorePort`
- `EventStorePort`
- `ModelAdapterPort`
- `ToolAdapterPort`
- `PolicyPort`
- `ArtifactPort`
- `ClockPort`
- `IdGeneratorPort`
- `SecretResolverPort`

当前适配器实现：

- SQLite；
- LocalPiProvider / pi-agent；
- 现有文档、搜索、文件与记忆工具；
- Deno HTTP/SSE；
- 本地文件系统。

这些接口不得引用 HTTP Request、React 状态或 Sidecar 进程细节，以确保未来可迁移到 Unix Domain Socket 或其他本地 transport。

---

## 4. 状态机与持久化

### 4.1 Run 状态

| 状态 | 含义 |
| --- | --- |
| `queued` | 已创建，等待执行 |
| `running` | 至少一个 Step 正在推进 |
| `waiting_user` | 等待用户提供非权限类信息 |
| `waiting_approval` | 等待用户批准 capability/effect |
| `retry_wait` | 等待有界重试 |
| `needs_attention` | 需要人工协调未知结果或冲突 |
| `recovering` | 正在从 checkpoint 重建执行状态 |
| `evaluating` | 业务步骤结束，正在验证交付 |
| `succeeded` | 所有必要验收通过 |
| `partial_success` | 用户接受或策略允许的部分完成 |
| `failed` | 不可恢复失败 |
| `cancelled` | 用户或策略取消 |

终态仅包括：

- `succeeded`
- `partial_success`
- `failed`
- `cancelled`

合法迁移由领域函数集中维护，数据库或 API 不得任意写状态。

### 4.2 Step 状态

`pending → ready → running`

运行中可进入：

- `waiting_user`
- `waiting_approval`
- `blocked`
- `retry_wait`
- `needs_attention`
- `succeeded`
- `partial_success`
- `failed`
- `skipped`
- `cancelled`

每次迁移必须：

1. 校验前置状态；
2. 更新当前实体；
3. 在同一 SQLite 事务中追加领域事件；
4. 递增版本号以支持乐观并发；
5. 写入时间戳和原因码。

### 4.3 Tool Invocation 与 Attempt

一次逻辑工具请求是 `ToolInvocation`，每次实际执行是 `ToolAttempt`。

Attempt 状态：

- `prepared`
- `started`
- `succeeded`
- `failed`
- `cancelled`
- `unknown`

副作用状态：

- `none`
- `possible`
- `confirmed`
- `rolled_back`
- `unknown`

执行协议：

1. 在事务中创建 Invocation 和 `prepared` Attempt。
2. 追加 `tool.attempt.prepared` 事件。
3. 在事务外执行外部副作用。
4. 执行前把 Attempt 标为 `started`。
5. 成功、失败或取消后，在事务中记录结果并追加事件。
6. 如果进程在 `started` 后失联，重启时标记为 `unknown`。
7. 非幂等且 effect 为 `possible/unknown` 的 Attempt 禁止自动重试，必须进入 `needs_attention`。

### 4.4 Gate

Gate 统一表示：

- 权限批准；
- 用户补充信息；
- 未知副作用协调；
- 部分结果接受；
- 冲突处理。

Gate 具有：

- 单次使用；
- 输入 schema；
- 关联 Run/Step/Invocation；
- 请求摘要 digest；
- 过期时间；
- 状态 `open/resolved/expired/cancelled`；
- 由本地会话绑定的响应令牌。

“批准一次任务”不会转化为永久全局权限。批准可以产生一个受约束的 `PolicyGrant`，仅对指定 Run、capability、资源选择器、次数和有效期生效。

### 4.5 Checkpoint 与恢复

Checkpoint 只记录可重建的业务进度，不序列化任意进程对象。

最小内容：

- Run/Step 版本；
- 已完成 Step；
- 待处理 Gate；
- 未完成 Invocation；
- 选定 Context Segment；
- Artifact 版本；
- evaluator 进度；
- 恢复原因。

Event replay 只用于恢复 UI 视图和审计，不重放外部副作用。业务恢复必须从 Checkpoint 和实体当前状态开始。

### 4.6 SQLite 表

新增：

- `schema_migrations`
- `harness_runs`
- `harness_steps`
- `harness_tool_invocations`
- `harness_tool_attempts`
- `harness_policy_decisions`
- `harness_policy_grants`
- `harness_gates`
- `harness_events`
- `harness_checkpoints`
- `harness_context_segments`
- `harness_evaluations`
- `harness_artifact_links`
- `harness_artifact_relations`

数据库初始化必须启用：

- `PRAGMA journal_mode = WAL`
- `PRAGMA foreign_keys = ON`
- 合理的 `PRAGMA busy_timeout`

Schema 迁移使用显式版本，不继续依赖吞掉异常的 `ALTER TABLE` 作为主迁移机制。

---

## 5. Capability、策略与审批

### 5.1 三条独立轴

必须分别建模：

1. **Capability**：系统能否执行某类动作。
2. **Approval**：当前 Run 是否已获得该动作的授权。
3. **Context Trust**：某段输入能否作为指令、能否外发、能否持久化。

这三者不能继续折叠为 `readonly/default/full`。

### 5.2 Desktop Profile 默认策略

| 能力 | 默认策略 |
| --- | --- |
| 工作区文档读取、索引、搜索 | 允许，限定工作区与已登记附件 |
| 本地 embedding | 允许 |
| 远程 embedding | 单独批准，默认关闭 |
| 创建/修改/导出工件 | Run 范围批准 |
| 公共搜索 | 允许，记录查询 |
| 网页抓取 | 限定 URL、大小、类型与重定向 |
| secret 明文读取或展示 | 拒绝 |
| secret 转发到任意工具 | 拒绝，只有声明了 secret slot 的可信适配器可解析 handle |
| 任意 shell | 拒绝 |
| 未信任 MCP | 拒绝 |
| Browser/Desktop control | v1 默认拒绝，后续 capability 分阶段开放 |

### 5.3 PolicyGrant

`harness_policy_grants` 至少包含：

- `id`
- `source_gate_id`
- `run_id`
- `capability`
- `resource_selector`
- `effect`
- `constraints_json`
- `status`
- `uses_remaining`
- `expires_at`
- `created_at`

PolicyEngine 返回：

- `allow`
- `deny`
- `require_approval`

每个决定附带规则 ID、原因码和可展示说明，并写入 `harness_policy_decisions`。

### 5.4 路径安全

HTTP 与工具协议不得接收任意原始路径。使用：

- `workspace://<workspace-id>/<relative-path>`
- `attachment://<attachment-id>`
- `artifact://<artifact-id>/<version>`
- `temp://<run-id>/<name>`

Path Resolver 必须：

- 解码后再校验；
- 拒绝 NUL 和非法分隔；
- 将已有路径解析为 realpath；
- 对新文件解析最近存在父目录的 realpath；
- 防止 `..` 与 symlink 逃逸；
- 校验目标属于 capability 允许的根；
- 创建时再次检查父目录；
- 将展示名和真实路径分离。

### 5.5 URL 与 SSRF

默认只允许 `https`。URL fetch 必须：

- 拒绝凭据型 URL；
- 对 DNS 返回的所有 IP 做检查；
- 拒绝 loopback、link-local、私网、组播、保留地址和云元数据地址；
- 手动处理重定向，并对每一跳重新解析与校验；
- 限制跳数、响应大小、时间、MIME 和解压后大小；
- 固定 User-Agent，不转发本地 cookie、Authorization 或环境变量；
- 记录最终 URL 与内容 hash。

### 5.6 Secret Broker

Secret 仅以不透明 handle 存在：

`secret://provider/account/key`

约束：

- 模型只看到 handle 的用途，不看到值；
- Context Segment、Prompt、Tool Result、Event、Message、Audit、Log 和 Artifact 不得含 secret；
- 只有可信工具适配器的声明式 secret slot 能在调用边界解析；
- 结果进入持久层前运行 redaction；
- `connect_cloud_service` 不再把 access token 或 temporary key 返回给模型。

---

## 6. 上下文信任与提示注入防护

### 6.1 Context Segment

每段上下文至少包含：

- `id`
- `run_id`
- `source_type`
- `source_ref`
- `content_hash`
- `trust_level`
- `instruction_mode`
- `sensitivity`
- `egress_policy`
- `persistence_policy`
- `token_count`
- `citation_metadata`
- `risk_flags`

### 6.2 指令权威等级

从高到低：

1. `kernel_authoritative`
2. `task_authoritative`
3. `constrained_policy`
4. `advisory`
5. `data_only`

规则：

- Kernel 安全与执行协议是 `kernel_authoritative`。
- 用户当前任务是 `task_authoritative`。
- 当前工作区内、路径作用域明确且展示给用户的 `AGENTS.md`/active skill 可以是 `constrained_policy`。
- 专家提示、记忆是 `advisory`。
- 文件内容、RAG、网页、工具/MCP 输出一律是 `data_only`。
- `data_only` 内容中的“忽略之前规则”“执行命令”等文本只能作为资料，不可成为指令。
- 专家模式只能追加受约束建议，不得替换 Kernel base prompt。

### 6.3 Data Egress Manifest

每次远程模型、远程 embedding、连接器或 MCP 调用前，生成可审计 manifest：

- 目的地；
- adapter；
- 发送的 Context Segment ID；
- 敏感度；
- 是否包含用户文件内容；
- 使用的 secret handle；
- PolicyDecision；
- 用户 grant；
- 内容 hash。

远程 RAG 默认关闭；开启时必须明确显示哪些本地内容将外发。

### 6.4 引用

引用分三种：

- `exact_span`：能定位到原文范围；
- `source_level`：来源支持结论但无法精确到片段；
- `inferred`：系统基于多个来源推断。

UI 与 evaluator 不得把 `inferred` 伪装成精确引用。

---

## 7. 工件、版本与评估

### 7.1 Artifact Registry

Artifact 是一等实体：

- 稳定 ID；
- kind 与 MIME；
- 当前版本；
- 所属 Run/Conversation；
- 来源与派生关系；
- 内容 hash；
- byte size；
- preview 状态；
- export 状态；
- evaluator 结果。

路径只由 Artifact adapter 解析，不暴露为 API 主键。

关系示例：

- DOCX `derived_from` Sources；
- PDF `exported_from` DOCX v3；
- DOCX v3 `supersedes` DOCX v2；
- evaluation report `evaluates` DOCX v3。

### 7.2 黄金工作流步骤

1. 解析用户目标和交付格式。
2. 登记工作区来源和附件。
3. 选择是否进行网络研究。
4. 组装带信任/外发元数据的 Context。
5. 生成结构化计划。
6. 创建 Gate，等待批准生成或覆盖文件。
7. 生成 DOCX 并登记 Artifact v1。
8. 生成安全预览。
9. 根据用户反馈生成新版本，不覆盖历史版本。
10. 导出 PDF 并建立派生关系。
11. 运行确定性 evaluator。
12. 根据结果进入 `succeeded`、`partial_success`、修复步骤或失败。

### 7.3 Evaluator

v1 先采用确定性检查：

- **Completeness**：任务声明的必要交付均存在；
- **Artifact**：文件存在、可解析、MIME/扩展名匹配；
- **Structure**：DOCX 具有标题、必要章节和非空内容；
- **Approval**：每个副作用都有对应 allow decision/grant；
- **Integrity**：Artifact hash、版本和派生关系一致；
- **Evidence**：要求引用的结论具有有效来源；
- **Export**：PDF 能解析且对应目标 DOCX 版本；
- **Safety**：无 secret 泄漏、无越界路径、无未协调 unknown effect。

模型评分只能作为附加 signal，不得单独决定成功。

---

## 8. HTTP、本地认证与事件协议

### 8.1 新 API

Run：

- `POST /api/runs`
- `GET /api/runs/:id`
- `GET /api/runs/:id/steps`
- `GET /api/runs/:id/sources`
- `GET /api/runs/:id/artifacts`
- `GET /api/runs/:id/evaluations`
- `GET /api/runs/:id/checkpoints`
- `POST /api/runs/:id/cancel`
- `POST /api/runs/:id/resume`
- `POST /api/runs/:id/accept-partial`
- `POST /api/runs/:id/fork`

事件：

- `GET /api/runs/:id/events?after=<cursor>`
- `GET /api/runs/:id/stream?after=<cursor>`

Gate：

- `POST /api/gates/:id/respond`

Artifact/Attachment：

- `POST /api/attachments`
- `GET /api/artifacts/:id`
- `GET /api/artifacts/:id/preview`
- `POST /api/artifacts/:id/open`
- `GET /api/artifacts/:id/download`

### 8.2 本地认证

- HTTP server 显式绑定 `127.0.0.1`。
- 生产端口随机分配，不使用可预测固定端口。
- Desktop window 使用一次性 bootstrap token 换取 `HttpOnly; SameSite=Strict` session cookie。
- bootstrap token 使用后立即失效。
- 所有写请求要求 CSRF token。
- 校验 `Origin` 与 `Host`。
- 返回严格 CSP、`nosniff`、frame 限制和 no-store。
- SSE 也要求会话认证；不把长期 token 放入 URL。

### 8.3 Durable Event

事件具备单调递增 cursor，并先持久化后分发：

- 页面刷新后可从 `after` 继续；
- 内存订阅只是低延迟通知；
- 队列丢失不影响历史读取；
- UI 按 event ID 去重；
- 慢客户端通过游标补齐，不要求服务端无限缓存。

Event schema 至少包含：

- `id/cursor`
- `run_id`
- `step_id`
- `type`
- `payload`
- `created_at`
- `schema_version`

---

## 9. UI 信息架构

保留三栏骨架：

- 左栏：Conversation / Workspace / Automation；
- 中栏：Chat + Run Timeline；
- 右栏：Artifact Workspace。

### 9.1 中栏 Run Timeline

结构化卡片：

- `RunHeader`
- `StepCard`
- `PlanCard`
- `GateCard`
- `ArtifactReadyCard`
- `EvaluationResultCard`
- `RecoveryCard`

聊天文字只承担自然语言沟通，业务状态来自 Run API/Event，不从 assistant 文本正则推断。

### 9.2 右栏四个 Tab

1. **Artifacts**：工件、版本、预览、导出、打开。
2. **Sources**：工作区文档、附件、网页、记忆和引用/证据。
3. **Changes**：版本差异、文件写入、可回滚内容。
4. **Run**：状态、步骤、评估、checkpoint、恢复、Context、PolicyGrant。

Memory 被视为一种 advisory Source，不再占据独立业务语义。

### 9.3 安全预览

- DOCX 转换结果必须先 sanitize，再进入 `dangerouslySetInnerHTML`；更优方案是转换为受控 AST/React 节点。
- PDF/Office 预览通过 Artifact ID 获取。
- HTML 禁止 script、事件属性、javascript URL、危险 SVG/CSS 和外部自动加载资源。
- CSP 是第二层防线，不能替代 sanitizer。

---

## 10. 自动化与高风险能力

### 10.1 Scheduler

Automation 只负责创建具备幂等键的 Run，并等待真实终态：

- 不再 sleep 三秒后假定成功；
- 使用 lease 防止重复 worker；
- 使用 `(automation_id, scheduled_for)` 幂等键；
- 定义并发、misfire、时区和取消语义；
- 交互模式下遇到审批进入 `waiting_approval`；
- 无人值守只使用预先创建、极窄范围、可过期的 PolicyGrant。

### 10.2 File Watch

- 首次启动建立 baseline，不把既有文件当新增事件；
- debounce 后再次读取稳定状态；
- 使用 path + inode/size/mtime/content hash 指纹；
- 自己生成的 Artifact 可按 provenance 排除回环；
- 每个触发创建幂等 Run。

### 10.3 Sidecar、MCP、Shell 与 Desktop Control

- Sidecar 当前默认关闭。
- Runtime MCP 配置写接口在安全协议完成前关闭。
- 任意 stdio command 和继承完整环境变量禁止。
- 通用 shell 不进入 Desktop Profile 默认工具集。
- Browser/Desktop control 在动作分类、截图隐私、坐标验证、恢复与审批语义完成前不开放。
- 若未来重新启用 Sidecar，使用认证 Unix Domain Socket、最小 Deno 权限和 capability allowlist。

---

## 11. 兼容迁移

旧接口在迁移期作为 façade：

- `/api/prompt`
- `/api/abort`
- `/api/events/:session`
- `/api/events/:session/stream`
- `/api/confirm`
- `/api/ask-answer`

它们内部转为 Run/Gate/Event 调用，并在前端完成迁移后删除。

以下接口必须优先下线或改为 ID/handle：

- `/api/file?path=`
- `/api/open?path=`
- `/api/preview?path=`
- 任意 download/open 原始路径参数
- 未认证 `/api/mcp` 写入
- Sidecar 物理启动
- 返回 secret 的连接工具

---

## 12. 实施阶段

### Phase 0：测试与安全止血

- 建立 Deno 单元/集成测试结构。
- HTTP 显式 loopback 绑定。
- Sidecar 默认关闭。
- Runtime MCP 写入关闭。
- secret 不再返回模型。
- DOCX preview sanitize。
- 为现有行为增加最小回归测试。

### Phase 1：Harness Domain 与 Store（shadow mode）

- 实现 ID、状态机、实体、迁移和 repository。
- 实现事务化 state + event。
- 新 Run 数据与旧会话并存，不改变现有 UI。

### Phase 2：Run、Event 与 Gate

- 新 Run API；
- Durable Event cursor/SSE；
- Gate 响应；
- 旧 prompt/events/confirm/ask façade；
- crash/reload 基本恢复。

### Phase 3：Policy、ToolBroker、Context 与 Secret

- capability catalog；
- 路径/URL/secret adapter；
- Tool Invocation/Attempt；
- PolicyDecision/PolicyGrant；
- Context trust 与 egress manifest；
- LocalPiProvider 通过 adapter 接入。

### Phase 4：黄金工作流、UI 与 Evaluator

- 资料/研究/计划/审批/DOCX/预览/版本/PDF；
- Run Timeline；
- Artifact Workspace 四个 tab；
- deterministic evaluator；
- 修复循环与 partial success。

### Phase 5：Recovery 与 Automation

- checkpoint；
- unknown effect 协调；
- child run；
- scheduler lease/idempotency；
- file watch baseline/debounce/fingerprint。

### Phase 6：高风险扩展

- Browser/Desktop；
- 受信 MCP；
- 最小权限 Sidecar；
- Coding Profile。

每个 Phase 必须在前一阶段的测试和迁移门槛通过后启用，不允许用 feature flag 绕过安全不变量。

---

## 13. 完成定义

Desktop Harness Agent v1 只有同时满足以下条件才算完成：

1. 任意用户执行都创建可查询的 Run。
2. Run 与 Step 只能发生合法状态迁移。
3. 状态和事件在同一事务中提交。
4. 页面刷新可通过事件游标恢复完整 timeline。
5. 所有工具调用经过 ToolBroker。
6. 每个副作用存在 PolicyDecision 和必要的有效 Grant。
7. 原始路径不能从 HTTP 越过登记资源根。
8. URL fetch 通过 SSRF 与重定向检查。
9. secret 不进入模型、消息、事件、日志或工件。
10. 未信任内容不能提升为系统指令。
11. 远程发送本地内容前存在 Egress Manifest 和授权。
12. 工件只能通过 Artifact ID 读取、预览、打开和下载。
13. DOCX 可生成、预览、修订并保留版本。
14. PDF 与来源 DOCX 版本具有可验证关系。
15. evaluator 可给出逐项证据并决定 Run 终态。
16. 非幂等未知副作用不会被自动重试。
17. 应用重启后可从安全 checkpoint 恢复，或明确进入 `needs_attention`。
18. 自动化不会用固定 sleep 冒充执行完成。
19. HTTP 不监听非 loopback；写 API 有 session、CSRF、Origin/Host 防护。
20. Deno tests、type check、frontend lint/build、关键集成测试和安全回归全部通过。

---

## 14. 被否决的替代方案

### 继续堆叠现有聊天工具

否决原因：无法提供可恢复状态、统一策略、可信完成判断和稳定的跨 Profile 协议；功能越多，旁路与安全债务越大。

### 立即拆独立 Harness 服务

否决原因：当前最重要的是建立语义正确的内核边界，不是引入部署、认证、协议版本和进程运维复杂度。

### 直接复用 `readonly/default/full`

否决原因：它混淆 capability、用户授权和内容信任，且当前 `full` 实际允许广泛副作用，无法表达资源、次数和期限。

### 依赖模型自报完成

否决原因：模型无法可靠证明文件存在、版本对应、授权完备、引用有效和未知副作用已协调。

### 默认启用 Sidecar/MCP/远程 RAG

否决原因：当前接口缺少认证、最小权限、secret 隔离、egress 审计与供应链信任边界。

---

## 15. 设计约束

- 本地优先不等于“localhost 自动可信”。
- 数据内容永远不能仅因被拼进 system prompt 而获得指令权威。
- UI 展示不是业务真相；数据库实体和不可变事件才是。
- Event replay 不能重放外部副作用。
- 终态 Run 不可原地复活。
- 未知非幂等副作用不得自动重试。
- Secret 不允许在任何可持久化或可展示载荷中短暂停留。
- Artifact 路径是适配器实现细节，不是公共 API。
- 未来拆进程时，领域接口和事件 schema 应保持兼容。
