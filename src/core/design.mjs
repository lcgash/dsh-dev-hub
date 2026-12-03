/**
 * 实施方案（Design Confirmation）：纯逻辑，不读盘、不调模型。
 *
 * 需求澄清解决「做什么/验收是什么」，这里解决「怎么改、改哪些文件/符号、
 * 契约与回滚怎么处理」。产出是台账里的结构化对象 `workflow.design`：
 * - 确认后冻结成评审基线，Context Pack 与审核员提示词都引用它；
 * - 技术文档只是它的渲染视图，不依赖飞书/本地文档是否存在；
 * - 小改动可以跳过，但跳过要记录原因；
 * - 模型不可用时用规则兜底，保证建流程不被方案生成阻塞。
 *
 * 浏览器端也要 import 这个模块（designPolicy/摘要），所以不能用 node:crypto；
 * basisHash 只需要「同一方案得到同一指纹」，用纯 JS 的稳定短哈希即可。
 */
export const DESIGN_ACTIONS = ['add', 'modify', 'delete', 'rename', 'test', 'docs']
export const CONTRACT_KINDS = ['api', 'data', 'i18n', 'config', 'event']
export const DESIGN_STATUSES = ['pending', 'approved', 'skipped']
export const DESIGN_MODES = ['required', 'optional', 'skipped']

/** 稳定短哈希（16 位 hex）：只用于方案语义指纹，不承担密码学用途。 */
function stableHash(value) {
  const source = typeof value === 'string' ? value : JSON.stringify(value ?? null)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index)
    h1 ^= code
    h1 = Math.imul(h1, 16777619)
    h2 ^= code + index
    h2 = Math.imul(h2, 2246822519)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

const MAX_SUMMARY = 2000
const MAX_TEXT = 4000
const MAX_SHORT = 400
const MAX_OPTIONS = 3
const MAX_CHANGES = 50
const MAX_CONTRACTS = 12
const MAX_VERIFICATION = 20
const MAX_LIST = 12
const MAX_PATH = 500

/** 只接受仓库内相对路径；不允许绝对路径、盘符、.. 与 .git（与台账其它路径规则一致）。 */
export function safeDesignPath(value) {
  const raw = String(value ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!raw) return ''
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return ''
  const segments = raw.split('/')
  if (segments.includes('..') || segments[0] === '.git') return ''
  return raw.slice(0, MAX_PATH)
}

function text(value, max = MAX_TEXT) {
  return String(value ?? '').trim().slice(0, max)
}

function strings(value, maxItems = MAX_LIST, max = MAX_SHORT) {
  return (Array.isArray(value) ? value : [])
    .map((entry) => text(entry, max))
    .filter(Boolean)
    .slice(0, maxItems)
}

function uniquePaths(value) {
  const out = []
  const seen = new Set()
  for (const entry of Array.isArray(value) ? value : []) {
    const path = safeDesignPath(entry?.path ?? entry)
    if (!path || seen.has(path)) continue
    seen.add(path)
    out.push(path)
  }
  return out
}

/** 方案 agent 的返回契约：只认这些字段，其它字段忽略。 */
export const DESIGN_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    current: { type: 'string' },
    options: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          whyNot: { type: 'string' },
          risks: { type: 'array', items: { type: 'string' } },
        },
        required: ['title'],
        additionalProperties: true,
      },
    },
    recommendedOptionId: { type: 'string' },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          symbol: { type: 'string' },
          action: { type: 'string', enum: DESIGN_ACTIONS },
          why: { type: 'string' },
        },
        required: ['path', 'action'],
        additionalProperties: true,
      },
    },
    contracts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: CONTRACT_KINDS },
          detail: { type: 'string' },
          migration: { type: 'string' },
        },
        required: ['kind', 'detail'],
        additionalProperties: true,
      },
    },
    compatibility: { type: 'string' },
    rollback: { type: 'string' },
    verification: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          acceptance: { type: 'string' },
          how: { type: 'string' },
          testPath: { type: 'string' },
        },
        required: ['how'],
        additionalProperties: true,
      },
    },
    assumptions: { type: 'array', items: { type: 'string' } },
    openQuestions: { type: 'array', items: { type: 'string' } },
    nonGoals: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'changes'],
  additionalProperties: true,
}

function promptList(items, empty = '（空）') {
  return (items ?? []).map((item) => `- ${item}`).join('\n') || empty
}

/**
 * 给方案 agent 的指令：基于仓库证据给出“推荐方案 + 改动点 + 契约/回滚 + 验证”。
 * 只允许读候选文件与调用方，禁止编造；不确定的内容必须进 assumptions/openQuestions。
 */
export function buildDesignPrompt({
  description,
  spec = {},
  recon = {},
  scope = [],
  plan = {},
  answers = {},
  constraints = [],
  commands = {},
  intent = 'feature',
  language = '',
  noTools = false,
} = {}) {
  const files = (recon?.files ?? []).slice(0, 8)
  // 需求/计划文本可能很长：逐个截断，避免一次 prompt 把外部 CLI 拖进长上下文。
  const join = (items, { maxItems = 8, maxChars = 1600, maxItem = 600 } = {}) => {
    const values = (Array.isArray(items) ? items : []).slice(0, maxItems).map((item) => text(item, maxItem))
    return values.join('；').slice(0, maxChars)
  }
  const stepList = (plan?.steps ?? []).slice(0, 15).map((step) => text(step, 600))
  const acceptanceList = (plan?.acceptance ?? []).slice(0, 10).map((entry) => text(entry, 600))
  return [
    '你是「DevHub 开发工作站」的实施方案设计助手。你只做只读调研与方案设计，不改任何文件、不运行会写盘或改变环境的命令。',
    '目标：在已有需求澄清与规则计划的基础上，给出一个可执行、可确认、可对照的实现方案。',
    '',
    `【用户描述】${text(description, 6000)}`,
    '',
    '【已确认需求】',
    `- 根本问题：${text(spec.problem, 2000) || '（未确认）'}`,
    `- 目标：${join(spec.goals) || '（未确认）'}`,
    `- 非目标：${join(spec.nonGoals) || '（未确认）'}`,
    `- 验收：${join(spec.acceptance, { maxItems: 10 }) || '（未确认）'}`,
    `- 范围：${join(scope.length ? scope : (spec.scope ?? []), { maxItems: 12, maxChars: 1200, maxItem: 300 }) || '（未确认）'}`,
    `- 已确认取舍：${join((spec.decisions ?? []).map((entry) => `${entry.decision}${entry.why ? `（${entry.why}）` : ''}`), { maxItems: 6, maxChars: 1200 }) || '（无）'}`,
    `- 术语：${join((spec.glossary ?? []).map((entry) => `${entry.term}=${entry.meaning}`), { maxItems: 8, maxChars: 1200 }) || '（无）'}`,
    '',
    '【仓库探测证据】（只读这些候选及直接调用方，不要从零全仓搜索）',
    `候选文件与命中行：\n${promptList(files.map((file) => {
      const hits = (file.matches ?? []).slice(0, 3)
        .map((match) => `L${match?.line ?? '?'}: ${String(match?.text ?? '').trim().slice(0, 180)}`)
        .filter((hit) => !hit.endsWith(': '))
        .join(' / ')
      return `${file.path}${file.why ? `（${file.why}）` : ''}${hits ? `；命中：${hits}` : ''}`
    }), '（没有候选文件）')}`,
    '',
    '【规则计划（作为输入，不要求你服从其中步骤）】',
    `- 摘要：${text(plan.summary, 2000) || '（未生成）'}`,
    `- 步骤：\n${promptList(stepList, '（无）')}`,
    `- 验收：\n${promptList(acceptanceList, '（无）')}`,
    `- 工程量：${plan.estimate?.size || '?'} / ${plan.estimate?.days ?? '?'} 人日 / 置信度 ${plan.estimate?.confidence || '?'}`,
    `- 涉及模块：${(plan.modules ?? []).join('、') || '（无）'}`,
    '',
    '【已回答的追问】',
    `- ${(answers && Object.keys(answers).length) ? JSON.stringify(answers).slice(0, 2000) : '（无）'}`,
    '',
    '【仓库约束】',
    promptList((constraints ?? []).slice(0, 8).map((entry) => text(entry, 600)), '（无额外约束，以仓库 AGENTS.md 与门禁为准）'),
    `- 可用命令：${Object.entries(commands ?? {}).filter(([, value]) => value).map(([key, value]) => `${key}=${value}`).join('；') || '（未配置）'}`,
    `- 语言/技术栈提示：${language || '（未知，以实际读到的代码为准）'}`,
    `- 流程类型：${intent}`,
    '',
    '规则：',
    ...(noTools
      ? [
          '- 你不能读取文件（本调用没有工具权限）：只基于下面的需求、规则计划、候选文件与命中行生成方案，不要再声称“已读取”未提供的文件。',
          '- 不要编造具体的 `path:line`；拿不准的现状写进 assumptions/openQuestions，先给出可执行方案。',
          '- 时间盒 2 分钟：直接输出方案，不要反复推演或列举无关文件。',
        ]
      : [
          '- 时间盒：最多读 8 个文件（只用 Read/Grep/Glob），**不要派生子代理**（不要使用 Agent/SendMessage），不要运行 Bash，不要做多轮试探。',
          '- 如果 2 分钟内不足以确认，直接把不确定写进 assumptions/openQuestions，先给出可执行方案；不要为了补证据而超时。',
          '- 先读候选文件与直接调用方，确认现状；引用必须带 `path:line`，禁止编造不存在的文件、符号、接口或数据表。',
        ]),
    '- 推荐 1 个方案；另外最多给 2 个备选，说明为什么不选（备选不会被直接执行）。',
    '- changes 必须是仓库内相对路径（不要绝对路径/盘符/..）；只列本次真正要动或要新增的文件。',
    '- 接口/数据/迁移/i18n/配置变更必须写进 contracts；有存量数据或调用方时写清兼容与回滚。',
    '- verification 逐条对应验收标准，写清怎么验证（测试文件或命令）；无法自动验证的手工步骤也要写。',
    '- 不确定的前提写进 assumptions，需要用户拍板的写进 openQuestions；不要因为不确定就编造。',
    '- 方案要“刚好够用”：不做无关重构、不顺手改需求、不引入不必要的抽象。',
    '- 只输出 JSON，不要 Markdown：',
    JSON.stringify({
      summary: '一句话推荐方向',
      current: '现状与根因，含 path:line 证据',
      options: [{ id: 'a', title: '备选方案标题', summary: '怎么做', whyNot: '为什么不选', risks: ['风险'] }],
      recommendedOptionId: 'a',
      changes: [{ path: 'src/...', symbol: 'Class.method', action: 'modify', why: '因为...' }],
      contracts: [{ kind: 'api', detail: '接口/字段变化', migration: '迁移方式（没有就留空）' }],
      compatibility: '存量调用方/数据兼容说明',
      rollback: '回滚方式',
      verification: [{ acceptance: '对应哪条验收', how: '怎么验证', testPath: 'src/test/...' }],
      assumptions: ['需要确认的前提'],
      openQuestions: ['需要用户拍板的问题'],
      nonGoals: ['本次明确不做'],
    }),
  ].join('\n')
}

/** 语义哈希：只认会影响实现的字段，排除时间/引擎/备注。 */
export function designBasisHash(design) {
  const value = design ?? {}
  return stableHash({
    summary: text(value.summary, MAX_SUMMARY),
    current: text(value.current, MAX_TEXT),
    options: (value.options ?? []).map((option) => ({
      id: text(option.id, 40),
      title: text(option.title, MAX_SHORT),
      summary: text(option.summary, MAX_TEXT),
      whyNot: text(option.whyNot, MAX_TEXT),
    })),
    recommendedOptionId: text(value.recommendedOptionId, 40),
    changes: (value.changes ?? []).map((change) => ({
      path: safeDesignPath(change.path),
      symbol: text(change.symbol, 200),
      action: DESIGN_ACTIONS.includes(change.action) ? change.action : 'modify',
      why: text(change.why, MAX_TEXT),
    })),
    contracts: (value.contracts ?? []).map((contract) => ({
      kind: CONTRACT_KINDS.includes(contract.kind) ? contract.kind : 'api',
      detail: text(contract.detail, MAX_TEXT),
      migration: text(contract.migration, MAX_TEXT),
    })),
    compatibility: text(value.compatibility, MAX_TEXT),
    rollback: text(value.rollback, MAX_TEXT),
    verification: (value.verification ?? []).map((entry) => ({
      acceptance: text(entry.acceptance, MAX_TEXT),
      how: text(entry.how, MAX_TEXT),
      testPath: safeDesignPath(entry.testPath),
    })),
    assumptions: strings(value.assumptions),
    openQuestions: strings(value.openQuestions),
    nonGoals: strings(value.nonGoals),
  })
}

/** 规范化方案对象：agent 返回、接口入参、台账读取共用同一形状。 */
export function normalizeDesign(raw, { defaultStatus = 'pending' } = {}) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const allOptions = (Array.isArray(value.options) ? value.options : [])
    .map((option, index) => ({
      id: text(option?.id, 40) || `option-${index + 1}`,
      title: text(option?.title, 200),
      summary: text(option?.summary, MAX_TEXT),
      whyNot: text(option?.whyNot, MAX_TEXT),
      risks: strings(option?.risks, 6, MAX_SHORT),
    }))
    .filter((option) => option.title)
  // 推荐项即使排在截断线之后也要保留，否则界面会出现“推荐了不存在的方案”。
  const recommendedRaw = text(value.recommendedOptionId, 40)
  let optionRaw = allOptions.slice(0, MAX_OPTIONS)
  if (recommendedRaw && !optionRaw.some((option) => option.id === recommendedRaw)) {
    const recommended = allOptions.find((option) => option.id === recommendedRaw)
    if (recommended) optionRaw = [recommended, ...optionRaw.slice(0, MAX_OPTIONS - 1)]
  }
  const changes = (Array.isArray(value.changes) ? value.changes : [])
    .map((change) => ({
      path: safeDesignPath(change?.path),
      symbol: text(change?.symbol, 200),
      action: DESIGN_ACTIONS.includes(change?.action) ? change.action : 'modify',
      why: text(change?.why, MAX_TEXT),
    }))
    .filter((change) => change.path)
    .slice(0, MAX_CHANGES)
  const contracts = (Array.isArray(value.contracts) ? value.contracts : [])
    .map((contract) => ({
      kind: CONTRACT_KINDS.includes(contract?.kind) ? contract.kind : 'api',
      detail: text(contract?.detail, MAX_TEXT),
      migration: text(contract?.migration, MAX_TEXT),
    }))
    .filter((contract) => contract.detail)
    .slice(0, MAX_CONTRACTS)
  const verification = (Array.isArray(value.verification) ? value.verification : [])
    .map((entry) => ({
      acceptance: text(entry?.acceptance, MAX_TEXT),
      how: text(entry?.how, MAX_TEXT),
      testPath: safeDesignPath(entry?.testPath),
    }))
    .filter((entry) => entry.how)
    .slice(0, MAX_VERIFICATION)
  const optionIds = new Set(optionRaw.map((option) => option.id))
  const recommendedOptionId = optionIds.has(text(value.recommendedOptionId, 40))
    ? text(value.recommendedOptionId, 40)
    : (optionRaw[0]?.id ?? '')
  const status = DESIGN_STATUSES.includes(value.status) ? value.status : defaultStatus
  const skipped = value.skipped && typeof value.skipped === 'object'
    ? {
        reason: text(value.skipped.reason, MAX_SHORT) || '未记录原因',
        at: value.skipped.at || null,
        by: text(value.skipped.by, 80),
      }
    : null
  const revisions = (Array.isArray(value.revisions) ? value.revisions : [])
    .map((entry) => ({
      revision: Number.isFinite(Number(entry?.revision)) ? Number(entry.revision) : null,
      approvedAt: entry?.approvedAt || null,
      basisHash: text(entry?.basisHash, 32),
      reason: text(entry?.reason, MAX_SHORT),
      note: text(entry?.note, MAX_SHORT),
    }))
    .slice(0, 10)
  const normalized = {
    version: 1,
    status,
    required: Boolean(value.required),
    mode: DESIGN_MODES.includes(value.mode) ? value.mode : (value.required ? 'required' : 'optional'),
    revision: Number.isFinite(Number(value.revision)) && Number(value.revision) > 0 ? Number(value.revision) : 1,
    generatedAt: value.generatedAt || null,
    generatedBy: value.generatedBy === 'rules' ? 'rules' : 'agent',
    engine: ['dsh', 'claude', 'codex', 'pi'].includes(value.engine) ? value.engine : null,
    degraded: Boolean(value.degraded),
    summary: text(value.summary, MAX_SUMMARY),
    current: text(value.current, MAX_TEXT),
    options: optionRaw,
    recommendedOptionId,
    changes,
    contracts,
    compatibility: text(value.compatibility, MAX_TEXT),
    rollback: text(value.rollback, MAX_TEXT),
    verification,
    assumptions: strings(value.assumptions),
    openQuestions: strings(value.openQuestions),
    nonGoals: strings(value.nonGoals),
    approvalNote: text(value.approvalNote, MAX_SHORT),
    approvedAt: value.approvedAt || null,
    approvedBy: text(value.approvedBy, 80),
    skipped,
    revisions,
  }
  normalized.basisHash = designBasisHash(normalized)
  return normalized
}

const CORE_PATH_RE = /(^|\/)(db|dao|migration|migrations|mapper|repository|controller|auth|permission|security|payment|billing|order|account|concurrency|transaction|lock)(\/|$)|\/auth\/|\/security\/|\.sql$/i
const CONTRACT_PATH_RE = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|messages.*\.properties|i18n|locales?)(\/|$)|\/migration(s)?\/|\.sql$/i

/**
 * 方案分级：复用评审的风险哲学，不按文件数量盲目加流程。
 * - analysis：只读流程，跳过；
 * - S / 少于 1.5 人日、≤3 文件、不触核心路径与契约：可选（可直接开工）；
 * - 其余：必须生成并确认方案。
 */
export function designPolicy({ plan, files = [], scope = [], spec = {}, intent = 'feature' } = {}) {
  const estimate = plan?.estimate ?? {}
  const size = String(estimate.size ?? '').trim().toUpperCase()
  const days = Number(estimate.days)
  const paths = [...new Set([
    ...(Array.isArray(scope) ? scope : []),
    ...(Array.isArray(files) ? files.map((entry) => entry?.path ?? entry) : []),
    ...(Array.isArray(plan?.files) ? plan.files : []),
  ].map((entry) => String(entry ?? '').trim()).filter(Boolean))]
  const fileCount = new Set(paths).size
  const signals = []
  if (paths.some((path) => CORE_PATH_RE.test(path))) signals.push('触达核心路径')
  if (paths.some((path) => CONTRACT_PATH_RE.test(path))) signals.push('触及契约/迁移/文案')
  const decisions = (Array.isArray(spec?.decisions) ? spec.decisions : [])
  if (decisions.some((entry) => /不可逆|迁移|兼容|接口|回滚|删除|协议|数据库|库表/.test(String(entry?.decision ?? '')))) {
    signals.push('包含不可逆/兼容性决策')
  }
  if (String(intent) === 'analysis') {
    return { mode: 'skipped', required: false, reason: '分析流程只读：产出结论即可，不进入实现方案确认', signals: ['分析流程'] }
  }
  if (!size) {
    return { mode: 'required', required: true, reason: '没有可用的工程量估算：按中等风险要求方案确认', signals }
  }
  if ((size === 'S' || (Number.isFinite(days) && days < 1.5)) && fileCount <= 3 && !signals.length) {
    return { mode: 'optional', required: false, reason: `小改动（S / ${Number.isFinite(days) ? `${days} 人日` : '少于 1.5 人日'}，${fileCount} 个文件）：可直接开工，也建议先生成方案`, signals }
  }
  return {
    mode: 'required',
    required: true,
    reason: `需要确认实现方向（${size || '规模未知'}${signals.length ? `；${signals.join('；')}` : ''}）`,
    signals,
  }
}

/** 规则兜底：模型不可用时仍让用户看到改动面与验证方式，不阻塞建流程。 */
export function fallbackDesign({ plan, files = [], scope = [], spec = {}, policy = null, description = '' } = {}) {
  const candidates = [
    ...(Array.isArray(files) ? files : []),
    ...(Array.isArray(plan?.files) ? plan.files : []),
  ]
  const changed = uniquePaths(candidates.length ? candidates : scope)
  const design = {
    version: 1,
    status: 'pending',
    required: Boolean(policy?.required),
    mode: policy?.mode ?? (policy?.required ? 'required' : 'optional'),
    revision: 1,
    generatedAt: new Date().toISOString(),
    generatedBy: 'rules',
    engine: null,
    degraded: true,
    summary: text(plan?.summary, MAX_SUMMARY) || text(description, MAX_SUMMARY),
    current: '方案由规则兜底生成：尚未由模型复核调用链与现状，方向可能不完整。',
    options: [],
    recommendedOptionId: '',
    changes: changed.map((path) => ({ path, symbol: '', action: 'modify', why: '按仓库命中与已确认范围推导' })),
    contracts: [],
    compatibility: '',
    rollback: '',
    verification: (plan?.acceptance ?? []).map((acceptance) => ({
      acceptance: text(acceptance, MAX_TEXT),
      how: '按验收标准验证（工作站测试验证阶段执行）',
      testPath: '',
    })),
    assumptions: ['规则兜底方案：未读取调用链，需人工确认方向'],
    openQuestions: [],
    nonGoals: strings(spec?.nonGoals),
    approvalNote: '',
    approvedAt: null,
    approvedBy: '',
    skipped: null,
    revisions: [],
  }
  design.basisHash = designBasisHash(design)
  return design
}

const TEST_PATH_RE = /(^|\/)(tests?|__tests__|e2e|spec)\/|\.(test|spec)\.(?:[cm]?[jt]sx?|vue)$|Test\.(java|kt)$|_test\.(go|py)$/i
const DOC_PATH_RE = /(^|\/)(docs?|README|CHANGELOG|CHANGELOG\.zh-CN|LICENSE)(\/|\.|$)|^\.[A-Za-z]|\.md$/i

/**
 * 实际改动 vs 已确认方案声明：给评审/detail 一个可核对的机器事实。
 * 不自动判定“方向错误”——审核员仍要看 diff；但未声明改动与 scope 外改动会显式列出。
 */
export function designDeviation({ design, files = [], scope = [] } = {}) {
  const normalized = design && typeof design === 'object' ? normalizeDesign(design) : null
  if (!normalized) {
    return { ok: true, status: 'skipped', declared: [], changed: [], undeclared: [], outOfScope: [], missing: [], testChanges: [], docChanges: [], errors: [], warnings: [], reason: '没有实施方案记录' }
  }
  if (normalized.status !== 'approved') {
    return { ok: true, status: 'skipped', declared: [], changed: [], undeclared: [], outOfScope: [], missing: [], testChanges: [], docChanges: [], errors: [], warnings: [], reason: '实施方案尚未确认' }
  }
  const declared = [...new Set((normalized.changes ?? []).map((change) => safeDesignPath(change.path)).filter(Boolean))]
  const declaredSet = new Set(declared)
  const changed = [...new Set((Array.isArray(files) ? files : [])
    .map((file) => safeDesignPath(file?.path ?? file))
    .filter(Boolean))]
  const changedSet = new Set(changed)
  // 还没有任何实际改动时，不能把“方案声明但没改”当成偏离：那只是开发还没开始。
  if (!changed.length) {
    return {
      ok: true,
      status: 'pass',
      reason: '还没有实际改动',
      declared,
      changed,
      undeclared: [],
      outOfScope: [],
      missing: [],
      testChanges: [],
      docChanges: [],
      errors: [],
      warnings: [],
    }
  }
  const outOfScope = (Array.isArray(files) ? files : [])
    .filter((file) => file?.inScope === false)
    .map((file) => safeDesignPath(file?.path ?? file))
    .filter(Boolean)
  const testChanges = changed.filter((path) => TEST_PATH_RE.test(path))
  const docChanges = changed.filter((path) => DOC_PATH_RE.test(path))
  const undeclared = changed.filter((path) => !declaredSet.has(path) && !TEST_PATH_RE.test(path) && !DOC_PATH_RE.test(path))
  const missing = declared.filter((path) => !changedSet.has(path))
  const errors = []
  const warnings = []
  if (outOfScope.length) errors.push(`改动越出已确认 scope：${outOfScope.slice(0, 8).join('、')}${outOfScope.length > 8 ? ' 等' : ''}`)
  if (undeclared.length) errors.push(`改动未在方案中声明：${undeclared.slice(0, 8).join('、')}${undeclared.length > 8 ? ' 等' : ''}`)
  if (missing.length) warnings.push(`方案声明但实际未改：${missing.slice(0, 8).join('、')}${missing.length > 8 ? ' 等' : ''}`)
  if (testChanges.length) warnings.push(`方案未声明的测试改动（通常可接受）：${testChanges.slice(0, 6).join('、')}`)
  if (docChanges.length) warnings.push(`方案未声明的文档改动：${docChanges.slice(0, 6).join('、')}`)
  // scope 参数保留给调用方做二次判断（多库带成员前缀时由 Host 先标注 inScope）。
  void scope
  return {
    ok: errors.length === 0,
    status: errors.length ? 'fail' : warnings.length ? 'warn' : 'pass',
    reason: errors.length ? errors[0] : warnings.length ? warnings[0] : '实际改动与已确认方案一致',
    declared,
    changed,
    undeclared,
    outOfScope,
    missing,
    testChanges,
    docChanges,
    errors: errors.slice(0, 6),
    warnings: warnings.slice(0, 6),
  }
}

/**
 * 登记方案变更：内容可能未变，但“基于新证据继续/扩大范围”本身要留痕。
 * revision +1，并保留最近 10 条变更记录；审核/测试由 Host 负责作废。
 */
export function recordDesignRevision(design, { reason = '', note = '', by = 'local-user', at = new Date().toISOString() } = {}) {
  const current = normalizeDesign(design)
  const revision = (Number(current.revision) || 1) + 1
  const entry = {
    revision,
    approvedAt: at,
    basisHash: current.basisHash,
    reason: text(reason, MAX_SHORT) || '方案变更',
    note: text(note, MAX_SHORT),
  }
  return {
    ...current,
    revision,
    approvedAt: at,
    approvedBy: by || 'local-user',
    approvalNote: text(note, MAX_SHORT) || current.approvalNote,
    revisions: [...current.revisions, entry].slice(-10),
    basisHash: designBasisHash(current),
  }
}

/** 评分“方案是否真的具体”：给界面/门禁做提醒，不替代人工判断。 */
export function designCompleteness(design) {
  const value = normalizeDesign(design)
  const missing = []
  if (!value.summary) missing.push('缺少一句话方向')
  if (!value.current) missing.push('缺少现状与根因')
  if (!value.changes.length) missing.push('缺少改动点')
  if (!value.verification.length) missing.push('缺少验证方式')
  if (!value.compatibility) missing.push('缺少兼容说明')
  if (!value.rollback) missing.push('缺少回滚方式')
  return { ok: missing.length === 0, missing }
}

/** 供 Context Pack 一行摘要使用。 */
export function designSummary(design) {
  const value = design ?? {}
  if (value.status === 'skipped') return `方案确认已跳过（${value.skipped?.reason || '未记录原因'}）`
  if (!value.summary) return ''
  return `${value.summary}${value.degraded ? '（规则兜底）' : ''}`
}
