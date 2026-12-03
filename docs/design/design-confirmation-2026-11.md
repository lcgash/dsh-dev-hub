# 方案确认（Design Confirmation）设计稿

- 状态：P0 方案卡 + P1 开工门禁 + P2 偏离/方案变更已实现（2026-11-30）
- 范围：`src/core/design.mjs`（新增）、`src/index.mjs`、`src/core/store.mjs`、`src/core/context.mjs`、`src/core/techdoc.mjs`、`src/core/review.mjs`、`src/shared/api.mjs`、`src/client/*`、locale、测试
- 关联：需求澄清（`core/clarify.mjs`）、开发计划（`core/plan.mjs`）、技术文档（`core/techdoc.mjs`）、方案门禁（`core/design-gate.mjs`）

## 1. 问题

当前的聊天式入口把「需求确认」做得比较扎实：

`扫仓库 → 澄清（spec） → 规则生成计划 → 用户点「确认开工」 → 建流程 + 开开发会话`

但用户确认的仍然是「做什么、改哪些文件、几步」，而不是「怎么做」：

- `core/plan.mjs` 是规则推导：按 recon 命中的模块/文件生成步骤、验收、风险与工程量；
- 计划卡展示的是任务清单，不产出方案取舍、接口/数据契约、迁移与回滚；
- `techdoc` 虽然有「技术方案」，但聊天入口不要求它，正文通常在开发期才生成；
- `design-gate` 只在评审派发/详情页运行，代码已经写完才检查方案是否写清楚。

因此「实现方向错了」往往拖到独立评审才暴露，返工成本已经发生。需求澄清本身不应该承载方案：方案需要仓库证据和已确认范围，需求确认需要的是问题/目标/验收，两者混在一起会让澄清变得又长又难确认。

## 2. 目标与非目标

### 目标

1. 在「澄清完成」和「开工」之间增加一个**方案确认**关卡，用户能看到并确认实现方向。
2. 方案必须具体到可执行：现状与根因、推荐方案及取舍、文件/符号级改动点、接口/数据/兼容/回滚、验证方式、假设与未决问题。
3. 确认后把方案冻结为台账事实，进入 Context Pack 和评审提示词；后续实现以它为基线。
4. 小改动可豁免，避免「改一行也要写方案」；旧流程不受影响。
5. 方案生成失败时有规则兜底，不阻塞建流程。

### 非目标

- 不做多人审批/审批流；这是本机单用户开发工作站，确认人记为 `local-user`。
- 不替代独立评审：方案确认解决「方向」，评审继续解决「实现正确性、范围、风险」。
- 不强制创建飞书/本地技术文档；文档只是方案的渲染视图，审批记录在台账。
- 不要求每个 S 级小改动都写方案；用风险策略决定。
- 不在本设计里做团队级方案模板库（可以后续演进）。

## 3. 现状（代码事实）

| 环节 | 产物 | 是否确认实现方向 | 缺口 |
| --- | --- | --- | --- |
| 需求澄清 | `spec`：问题/目标/非目标/验收/范围/`decisions`/`glossary` | 部分 | 只有取舍碎片，没有成体系的实现方案 |
| 开发计划 | `plan`：summary/steps/acceptance/risks/estimate/modules/files | 否 | 规则生成的执行清单，不回答「为什么这样改」 |
| 技术文档 | `workflow.techDoc` + `buildTechDocMarkdown` | 否 | 聊天入口默认开发中创建；兼容/回滚常为“待补充” |
| 方案门禁 | `checkDesign` | 否 | 评审派发/详情页才跑，代码已写完 |
| 独立评审 | `reviewerPrompt` + 方向审核员 | 事后 | 方向错误在这时才被指出 |

补充事实：

- `missingForChatStart` 对聊天流程只要求根因、计划、验收、scope，不要求方案；
- `normalizePlan` 已有未被使用的 `approvedAt` 字段，说明“计划确认时间”早就有位置，但没有接成事实；
- `reviewRiskSignals` 已经能从 scope 越界、方案门禁 FAIL、核心路径、缺测试等信号抬升评审深度，方案确认可以复用这套风险哲学；
- `context.mjs` 的 `20-TASK.md` 已有「技术方案」标题位，适合增加「已确认实施方案」。

## 4. 总体方案

### 4.1 流程

```
用户一句话
  → 扫仓库（recon）
  → 需求澄清（spec）
  → 规则计划（plan：步骤/验收/风险/estimate）
  → 方案策略：required / optional / skipped
  → [需要时] 方案生成（agent，可规则兜底）
  → 方案与计划合并成一张卡
  → 用户确认方案 → 建流程（写 workflow.design，冻结 hash）
  → 开发会话（Context Pack 带已确认方案）
  → 独立评审（对照已确认方案；P2 检测偏离）
```

### 4.2 核心原则

1. **单卡确认**：不新增两个确认步骤。方案与计划在同一张「实施方案与开发计划」卡里展示，用户只点一次「确认方案并开工」。
2. **方案是一等产物**：`workflow.design` 是台账里的结构化对象，技术文档只是它的渲染；不依赖飞书登录/本地文档是否存在。
3. **确认即冻结**：确认时写入 `approvedAt`、`approvedBy`、`basisHash`、`revision`；后续代码按这个版本对照。
4. **审核对照**：审核员提示词增加方案基线；P2 用 diff 检测未声明改动，要求登记「方案变更」。
5. **小改动豁免**：S 且文件少、不触核心路径/契约时，方案可选；跳过要记录原因，不能静默。
6. **失败降级**：agent 失败时用 recon/plan 生成兜底方案并标 `degraded`，用户显式确认后仍可开工。

## 5. 方案卡内容

方案卡不是长文档，控制在 5～8 个可扫读区块：

1. **结论**：一句话推荐方向（`summary`）。
2. **现状与根因**：涉及入口/调用链/关键文件与符号（要求 `file:line` 证据，禁止编造）。
3. **推荐方案**：怎么做；为什么不做另外 1～2 个备选（备选只读展示）。
4. **改动点**：文件路径 + 符号 + 动作（新增/修改/删除）+ 原因；这是用户最关心的“具体可能怎么改”。
5. **契约与兼容**：接口字段/DTO/库表/迁移/i18n/配置；存量调用方与回滚方式。
6. **验证方式**：每条验收怎么验证、对应测试文件/命令。
7. **假设与未决问题**：哪些前提未验证，错了会怎样。
8. **明确不做**：从 spec 继承的非目标，防止范围蔓延。

示例（给 webhook 加重试）：

```
结论：在现有 WebhookService.deliver 内加有限重试，不引入新调度器
现状：WebhookService.deliver()（src/.../WebhookService.java:88）失败只打日志，调用方拿不到失败原因
推荐：新增 RetryPolicy（最多 3 次，指数退避），deliver 内循环；失败后写 retry-exhausted 日志
备选：新建独立重试队列（更重，需要调度器与存储，暂不做）
改动点：
  - WebhookService.java：deliver 加重试循环（修改）
  - RetryPolicy.java：新增策略对象（新增）
  - messages.properties：新增 2 个日志/提示 key（修改）
契约：HTTP 接口不变；任务表新增 retry_count 可空列（需迁移，向后兼容）
回滚：迁移加列不删数据；关闭重试只需回滚代码，旧任务按 0 次处理
验证：单测覆盖 500/超时/成功；手工触发一次 500 看日志与重试次数
假设：现有任务行允许新增可空列（待确认）；对方接口幂等（必须确认）
不做什么：不改投递协议、不加重试队列、不改前端
```

### 5.1 用户动作

- 默认选中推荐方案；只有一个推荐项时不显示单选。
- 可选按钮：
  - `确认方案并开工`（主操作）；
  - `换一种方案`（P1：带备注重新生成；P0 只支持“重新生成并说明”）；
  - `这次改动较小，跳过方案确认`（仅 `optional` 时出现，需二次确认并记录原因）；
  - `回到澄清补充需求`（不丢当前 spec，回到澄清对话）。
- 备注输入（可选）：`方案确认备注`，随设计写入台账，供开发/评审会话读取。

## 6. 生成策略

### 6.1 时机

先生成规则计划，因为 `estimate` 与命中文件是判断「要不要方案」的输入；再按策略生成方案。避免澄清每轮都调用方案 agent。

### 6.2 分级策略

`designPolicy({ plan, spec, files, scope, intent })`：

| 条件 | 策略 | 默认行为 |
| --- | --- | --- |
| `intent=analysis` | `skipped` | 只读分析，计划已足够；仍可手动生成方案 |
| S（<1.5 人日）且文件 ≤ 3 且不触核心路径/契约 | `optional` | 显示一句话方向，可跳过；跳过需记录 |
| M/L/XL，或触核心路径（db/api/auth/迁移/事务等），或 spec 有不可逆决策 | `required` | 必须生成并确认；生成失败可规则兜底但要显式确认 |
| 旧流程/老对话 | `legacy` | 不要求补方案，不阻塞 |

实现上复用 `reviewRiskSignals` 的核心路径正则与 `estimate`，不要另造一套风险判断。

### 6.3 方案 agent

新增 `DESIGN_SCHEMA` 与 `buildDesignPrompt`，输入：

- 用户描述、`spec`（problem/goals/nonGoals/acceptance/scope/decisions/glossary）；
- 已确认的 recon 文件与命中行/原因（只让模型读这些候选及调用方，避免全仓游走）；
- `plan`（steps/estimate/modules/files）；
- 仓库命令与规范摘要、intent；
- 明确要求：引用 `file:line`、列出假设、给 1 个推荐方案 + 最多 2 个备选、禁止编造未读文件。

超时与其它 agent 调用一致（建议 90s DSH / 180s 外部引擎）；失败返回可识别的错误，由 Host 兜底。

### 6.4 规则兜底

`fallbackDesign`：

- `summary` 取 plan summary；
- `changes` 取 plan files/scope；
- `verification` 取 plan acceptance；
- `current` 写「未由模型复核，基于仓库命中与规则计划」；
- `assumptions` 写「未读取调用链，方案可能不完整」；
- `degraded: true`。

卡片顶部显示「规则兜底方案」警示。`required` 时用户仍可确认，但确认文案要明示“未经过模型复核”。

## 7. 数据模型

### 7.1 `workflow.design`

```js
{
  version: 1,
  status: 'approved' | 'skipped',     // pending 不落盘，只存在聊天状态
  required: true,                     // 计划阶段策略的结果
  revision: 1,
  generatedAt, generatedBy: 'agent' | 'rules',
  engine: 'dsh' | 'claude' | 'codex' | 'pi' | null,
  degraded: false,
  summary: '一句话推荐方向',
  current: '现状与根因（含 file:line 证据）',
  options: [
    { id, title, summary, whyNot: '为什么不选', risks: [] }
  ],
  recommendedOptionId,
  changes: [
    { path, symbol?, action: 'add' | 'modify' | 'delete' | 'rename' | 'test' | 'docs', why? }
  ],
  contracts: [
    { kind: 'api' | 'data' | 'i18n' | 'config' | 'event', detail, migration? }
  ],
  compatibility: '存量调用方/数据兼容说明',
  rollback: '回滚方式',
  verification: [
    { acceptance, how, testPath? }
  ],
  assumptions: [],
  openQuestions: [],
  nonGoals: [],
  basisHash: '语义哈希（不含时间/引擎）',
  approvalNote: '用户确认备注',
  approvedAt, approvedBy: 'local-user',
  skipped: { reason, at, by },       // status='skipped' 时
  revisions: [                       // P2：方案变更记录，最新 10 条
    { revision, approvedAt, basisHash, reason, note }
  ]
}
```

限制：`options` ≤ 3、`changes` ≤ 50、`contracts` ≤ 12、`verification` ≤ 20，字符串按现有台账习惯截断；避免把大段 diff 塞进台账。

### 7.2 与 plan / provenance 的关系

- `plan` 仍是规则推导的执行清单；`design` 是方向与改动声明，不覆盖 plan 的 estimate/acceptance。
- 建流程时 `provenance` 增加：
  ```js
  design: { hash: design.basisHash, revision, status, approvedAt, promptVersion: 1 }
  ```
- 复用 `normalizePlan.approvedAt` 或新增 `design.approvedAt`；推荐用 `design.approvedAt`，计划确认时间不再单独维护。
- `basisHash` 由 `core/provenance.mjs` 的 `hashOf` 计算，排除 `generatedAt`、`engine`、`approvalNote` 等非语义字段。

## 8. API

### 8.1 新增 `POST /api/dev-hub/design`

请求：

```json
{
  "description": "...",
  "spec": { "...": "..." },
  "recon": { "tokens": [], "files": [] },
  "scope": ["src/..."],
  "plan": { "summary": "...", "steps": [], "estimate": {} },
  "answers": {},
  "intent": "feature"
}
```

响应：

```json
{
  "ok": true,
  "design": { "...": "..." },
  "engine": "dsh",
  "elapsedMs": 42000,
  "sessionId": "..." ,
  "degraded": false
}
```

约束：仅 loopback、仅 POST，与现有 `/plan`、`/clarify` 一致；agent 失败时 Host 返回 `fallbackDesign` 并带 `degraded: true`，不直接 500（除非请求参数非法）。

### 8.2 `/plan` 与 `create`

- `/plan` 保持现状，不调用方案 agent；方案生成在客户端拿到 plan 后再请求。
- `create` 的 body 增加可选 `design`；服务端做形状校验与冻结：
  - P0 只校验形状并落库，不阻塞开工；
  - P1 对 `design.required` 的新流程要求 `approved`/`skipped`，否则显式报错；
  - 旧流程不传 design → 保持旧行为；
  - `design` 写入 `workflow.design`，并把 hash 写入 `provenance`。
- P1 的 `missingForChatStart`：
  ```js
  if (workflow.design?.required && workflow.design.status !== 'approved' && workflow.design.status !== 'skipped') {
    missing.push('还没有确认实施方案')
  }
  ```
  仅对已存在 `design` 字段的新流程生效；没有字段的旧流程视为 legacy。

## 9. 客户端

### 9.1 聊天状态

- `pendingPlan` 扩展为 `{ id, plan, design, designConfirmed, selectedOptionId, approvalNote }`；
- 不新增独立 `pendingDesign`，避免两套确认状态；设计作为计划卡的子对象；
- `chat-store` 的 normalize 保留这些可选字段，旧本地对话加载为 null。

### 9.2 阶段

- 不新增 `design` 工作流阶段，避免 `STAGE_ORDER`/状态/报告大改；
- 方案确认是「计划」阶段内的一个检查点；计划卡上显示 `方案待确认 / 方案已确认 / 方案已跳过`。
- 生成中复用 `PHASE.planning`，文案改为「正在生成实施方案与计划…」；如需区分，可加 `PHASE.designing`，但不是必需。

### 9.3 计划卡

在现有 `PlanCard` 中插入方案区块（放在“计划步骤”之前，因为方向优先于步骤）：

- 方案状态徽标 + 推荐方案；
- 现状与根因（可折叠）；
- 改动点表格/列表（路径、符号、动作）；
- 契约/兼容/回滚（可折叠）；
- 验证方式与假设/未决（可折叠）；
- 备选方案（只读）；
- 备注输入；
- 主按钮改为「确认方案并开工」；`optional` 时增加跳过按钮（用自定义确认弹层二次确认）。

### 9.4 建流程

`startPlanned` 把 `pendingPlan.design` 与确认信息传给 `confirmAndStart`：

```js
design: pendingPlan.design
```

`confirmAndStart` 再传给 `deps.create` 的 body；Host 负责校验与冻结。

### 9.5 非聊天入口

- P0 不强制接入向导/手工创建流程；P1 在 `ItemEditor` 的技术方案卡里复用同一张方案卡，保证两种入口语义一致。
- 旧流程详情页展示 `design` 摘要（只读），不阻塞。

## 10. 台账、Context Pack 与技术文档

### 10.1 台账

- `normalizeWorkflow` 增加 `design: normalizeDesign(value.design)`；
- `missingForStart`/`missingForChatStart` 只对 `design.required` 生效；
- 报告/详情页读取 `design.status`、`approvedAt`、`changes` 做展示，不改阶段推导。

### 10.2 Context Pack

- 在 `20-TASK.md` 的标题组加入 `已确认实施方案`，位置放在【验收标准】之后、【技术方案】之前；
- 内容：
  ```
  【已确认实施方案】（实现以此为准；偏离要在变更点/报告里说明）
  - 状态：已确认（v1，2026-11-30）/ 已跳过（原因）
  - 推荐方案：...
  - 现状与根因：...
  - 改动点：
    - path（symbol）：动作 —— 原因
  - 契约/兼容/回滚：...
  - 验证：...
  - 假设/未决：...
  ```
- `contextHash` 的 `stable` 增加 `design: { status, revision, basisHash }`（只放语义哈希，不放 `generatedAt`，避免无意义抖动）。

### 10.3 技术文档

- `buildTechDocMarkdown` 优先使用 `workflow.design` 渲染：
  - 第 3 节「方案设计」用 `design.summary/current/changes`；
  - 第 4 节「接口/数据/兼容与回滚」用 `design.contracts/compatibility/rollback`；
  - 第 5 节「风险与未决问题」用 `design.assumptions/openQuestions`；
  - 第 6 节「验收与测试」用 `design.verification` + plan acceptance。
- 没有 design 的旧流程继续走现有模板与“待补充”。
- 方案确认时**不自动写仓库文件**（避免在确认前产生未审的文档改动）；用户在技术文档卡里点生成/同步时才落盘。
- `designGateFor` 无需改调用方式：它优先读本地文档，读不到则用 `buildTechDocMarkdown`，后者已包含方案内容。

### 10.4 方案门禁

- 方案确认前，用 `checkDesign(renderLocalDoc(...))` 校验“背景/方案/验收”是否真的写清；
- 有 error（例如兜底方案缺少设计段）时，卡片显式提示；`required` 时要求用户勾选“仍按兜底方案继续”才能确认；
- 评审时继续跑同一个 gate，作为机器检查事实，不替代审核员判断。

## 11. 独立评审

### 11.1 提示词

`reviewerPrompt` 增加：

```
【已确认实施方案（基线）】
- 状态/版本/确认时间
- 推荐方案
- 现状与根因
- 改动点（路径/符号/动作）
- 契约/兼容/回滚
- 验证方式
- 假设与未决

请先判断：实现方向是否与已确认方案一致；如有偏离，说明是必要扩展还是方向错误。
```

`REVIEWER_ROLES.direction.focus` 同步加入“是否偏离已确认方案”。

### 11.2 偏离检测（P2）

新增 `designDeviation({ design, files, scope })`，输出：

- `outOfScope`：现有 `inScope === false` 的文件（沿用）；
- `undeclared`：在 scope 内但不在设计 `changes`/`verification` 声明的代码/契约文件；
- `missingPlanned`：方案声明改了但实际没改（提醒）；
- `degraded`：方案为规则兜底。

处理策略：

- 未声明改动的代码/契约变化 → 方向审核员必须解释；通过前要求登记「方案变更」；
- 方案变更记录：
  ```js
  design.revisions: [{ revision, approvedAt, basisHash, reason, note }]
  ```
  记录后生成新的 `revision`，Context Pack/评审使用最新基线；
- `reviewRiskSignals` 增加 `design-deviation` 信号，抬升评审深度；
- 方案变更后 `verificationBasis` 加入 `designBasisHash`，旧测试结果自动过期（与现有 stale 机制一致）。

## 12. 兼容与迁移

- 旧流程：没有 `workflow.design` → `legacy`，不要求补方案，`deriveStage` 不变，评审提示词跳过方案段。
- 旧聊天对话：`pendingPlan.design` 缺失 → 加载为 null，继续用旧计划卡；不会因为刷新页丢进度。
- API：`/design` 为新增；`/plan` 不变；`create` 的 `design` 可选；老客户端不传也能建流程。
- 技术文档：旧文档无 design 内容时继续按现有模板生成，不做批量改写。
- 路径/进程：本设计只新增 JSON 台账字段和 HTTP 路由，不新增文件系统路径、命令或 shell 调用；Windows 兼容风险低。技术文档落盘仍走现有 `expandDocPath` 的仓库内相对路径与非法路径校验。
- 多语言：新增文案必须同时加 `locale/zh.json` 与 `locale/en.json`，并跑 `npm test` 的静态中文扫描；新增 label 会被 `i18n` 测试约束。

## 13. 代码级改动清单

| 文件 | 改动 |
| --- | --- |
| `src/core/design.mjs`（新增） | `DESIGN_SCHEMA`、`buildDesignPrompt`、`normalizeDesign`、`fallbackDesign`、`designPolicy`、`designDeviation`（P2）、`designBasisHash` |
| `src/shared/api.mjs` | `API.design = '/api/dev-hub/design'` |
| `src/shared/workflow.mjs` | 方向审核员 `focus` 增加“是否偏离已确认方案”；必要时新增文案 key |
| `src/index.mjs` | `/design` 路由（loopback/POST/agent/fallback）；`create` 校验并落库 `workflow.design` + provenance；`designGateFor`/`reviewerPrompt` 接方案；`missingFor*` 门禁 |
| `src/core/store.mjs` | `normalizeDesign`；`normalizeWorkflow` 增加 `design`；长度/枚举/哈希校验 |
| `src/core/context.mjs` | `20-TASK.md` 标题组加「已确认实施方案」；`buildContext` 输出方案段；`stable` 加 `design.basisHash` |
| `src/core/techdoc.mjs` | `buildTechDocMarkdown` 用 `workflow.design` 渲染第 3/4/5/6 节，替代“待补充” |
| `src/core/review.mjs` | `reviewerPrompt` 增加方案基线段；P2 增加 `design-deviation` 风险信号 |
| `src/client/chat-flow.mjs` | `PHASE.designing`（可选）、`generateDesign`、`designPolicy` 调用、`confirmAndStart` 透传 `design` |
| `src/client/chat.mjs` | `PlanCard` 增加方案区/选项/备注/跳过；`startPlanned` 传方案；`pendingPlan.design` 透传 |
| `src/client/chat-store.mjs` | `pendingPlan` normalize 保留 `design/selectedOptionId/approvalNote` |
| `locale/zh.json`、`locale/en.json` | 新增方案卡文案、按钮、状态与降级提示 |
| `test/*` | 新增 `design.test.mjs`；扩展 chat-flow/context/review/techdoc/i18n 用例 |

## 14. 实施分期

| 阶段 | 内容 | 交付 | 粗估 | 风险控制 |
| --- | --- | --- | --- | --- |
| P0 软门禁（影子） | `core/design.mjs` + `/design` + 方案卡 + 台账 + Context/评审提示词；UI 要求确认，但服务端不阻塞 | 用户可以提前看到方案并确认，评审开始对照 | M / 约 2 人日 | agent 不可用不影响建流程；先验证方案质量 |
| P1 门禁 | 新流程强制确认（`required`）；`missingForChatStart` 校验；非聊天入口复用方案卡 | 方向确认真正前置 | M / 约 1～1.5 人日 | 旧流程 legacy 不回溯；小改动可跳过 |
| P2 偏离 | diff vs 方案声明，未声明改动/契约变化需要方案变更；`design.revisions` 与 `verificationBasis` 纳入 designHash | 防止“确认完照样跑偏” | S/M / 约 1 人日 | 先 warn 再 block，观察误报 |

建议 P0 用 3～5 个真实流程观察：方案是否真的减少了方向性返工、用户是否只是无脑确认。确认有效后再开 P1 门禁。

## 15. 验收与测试

### 单测

- `test/design.test.mjs`：schema normalize 边界、选项/改动点截断、fallback 形状、`basisHash` 稳定（时间/引擎不影响）、`designPolicy` 的 S/核心路径/analysis 分支。
- `test/context.test.mjs`：`20-TASK.md` 含「已确认实施方案」；design hash 变化会让 `contextHash` 变化；旧流程无 design 不报错。
- `test/review.test.mjs`：reviewerPrompt 含方案基线；direction 视角文案；P2 偏离信号。
- `test/techdoc*.test.mjs`：design 已确认时文档不再留“待补充”；用户补充不被覆盖。
- `test/chat-flow.test.mjs`：`confirmAndStart` 透传 design；`startPlanned` 在 required 且未确认时阻塞；optional 跳过要记录原因。

### Host/集成

- `/design` 仅 loopback、POST；agent 超时/异常返回 fallback 且 `degraded: true`；
- `create` 带 design 时写入台账/provenance；不带 design 的旧调用保持行为；
- `missingForStart` 对 legacy 流程不误伤；
- 方案变更后 `verificationBasisHash` 变化，旧测试 `stale`（P2）。

### UI/回归

- SSR 渲染方案卡（含选项/改动点/备用方案/跳过按钮）；
- i18n 静态扫描与 key 对齐；
- `npm test`、`npm run typecheck`、`npm run build`；
- 回归现有 636+ 用例，尤其 chat-isolation、clarifications、review、context、techdoc、report。

## 16. 风险

1. **形式化确认**：用户无脑点“确认”。缓解：只让用户确认有歧义的方向（选项/假设），把细节折叠；卡片必须给证据与“不选另外方案的原因”，而不是一段泛泛描述。
2. **模型编造方案**：要求 `file:line` 证据、只读候选文件、列假设；`degraded` 显式标记；用户备注可纠正。
3. **方案与计划不一致**：P0 只让推荐方案可执行，备选只读；切换备选走重新生成，避免“选了 B 但计划还是 A 的文件”。
4. **延迟**：多一次 agent 调用；S 级默认跳过；生成中显示明确进度；失败不阻塞。
5. **过度流程化**：S 且低风险豁免；跳过要记录；旧流程不回溯。
6. **上下文抖动**：`contextHash` 只纳入 `design.basisHash`，不纳入生成时间/备注；方案变更才换哈希。

## 17. 待确认的决策（附建议）

| 决策 | 建议 | 备选 |
| --- | --- | --- |
| 方案卡是否与计划卡合并 | 合并为一张「实施方案与开发计划」，只确认一次 | 独立方案卡，两次确认 |
| 何时生成方案 | 计划后按 `designPolicy` 生成；S 可选 | 澄清 ready 后总是生成 |
| 备选方案是否可点选 | P0 只读；P1 支持“改用备选 → 重新生成” | P0 即可点选（需 plan 同步重算，复杂） |
| 小改动豁免阈值 | S 且 ≤3 文件、不触核心路径/契约 | 所有流程都强制 |
| 是否 P0 就阻塞开工 | 先 shadow 观察，再 P1 强制 | 立即强制 M+ |
| 方案确认时是否自动写技术文档 | 不自动写；用户点生成/同步 | 自动生成本地 md |
| 确认人身份 | `approvedBy: 'local-user'`（本机单用户） | 预留用户身份字段 |

## 18. 一句话

**值得做，但收益来自“确认后的基线 + 评审对照”，不是“多问几轮”。P0 方案卡与 P1 开工门禁已落地；下一步是 P2 的偏离检测。**


## 19. 实现记录（2026-11-30）

已落地：

- `src/core/design.mjs`：`DESIGN_SCHEMA` / `buildDesignPrompt` / `normalizeDesign` / `fallbackDesign` / `designPolicy` / `designBasisHash` / `designCompleteness`；
- `POST /api/dev-hub/design`：loopback/POST；agent 失败返回规则兜底（`degraded: true` + `warning`）；
- 聊天入口：规则计划之后按 `designPolicy` 生成方案；方案与计划合并成一张卡，用户只确认一次；S 可选、可选跳过要二次确认并落 `skipped` 原因；
- 台账：`create` 落 `workflow.design` 与 `provenance.design`；required 方案未确认时服务端拒绝建流程；旧流程没有 design 字段保持 legacy；
- Context Pack：`20-TASK.md` 增加「已确认实施方案」，`contextHash` 纳入 design 状态/版本/指纹；
- 技术文档：`buildTechDocMarkdown` 用已确认方案渲染方案/契约/兼容/回滚/验证/假设；
- 详情页与报告：流程详情回看方案摘要/改动点/兼容回滚；报告增加「实施方案」字段与方案块；
- 独立评审：`reviewerPrompt` 增加方案基线段；方向视角要求对照方案；`reviewRiskSignals` 对规则兜底/未确认方案抬升评审深度；
- P2 偏离检测：`designDeviation` 对比实际改动与方案声明，未声明/scope 外/声明未改/测试文档分开列出；进入审核员提示词与评审风险信号（`design-deviation`）；流程详情页显示偏离并要求登记方案变更；
- P2 方案变更：`design.revisions` + `POST /api/dev-hub/design-change`；登记后 revision+1，以当前实际改动重定方案基线（scope 外改动不自动吞入），作废评审与测试结论，并在历史里留痕；
- P2 验证基线：`verificationBasis` 纳入方案的 status/revision/basisHash，方案一变旧测试结论过期；
- 非聊天入口：流程详情页可以生成/确认实施方案（旧流程不强制），并回看已确认方案；
- 测试：`test/design.test.mjs`、host `/design`/`design-change` 与 create 冻结用例、chat-flow 方案透传/生成用例、i18n 文案。

尚未实现（保留为后续）：

- 备选方案可点选后自动重算计划（当前备选只读，切换需重新生成，避免“选了 B 但计划还是 A 的改动面”）；
- 方案确认时自动写技术文档（当前仍由用户点生成/同步，避免确认前产生未审的仓库文件改动）。

实现取舍：

- 方案指纹使用浏览器安全的稳定短哈希，不引入 `node:crypto`，保证 client 与 host 都能 import `core/design.mjs`；
- required 方案的“确认”在 UI 与 host 双重校验：UI 禁止未确认开工，host `create` 拒绝 `status: pending` 的 required 方案；
- 方案生成失败不阻塞：host 返回规则兜底，required 时用户仍需在卡片上显式确认，评审会把 `degraded` 当成风险信号；外部 Claude 方案任务只开放 Read/Grep/Glob（禁止 Agent/Bash），默认 300s 超时，兜底时把真实原因回传界面。
