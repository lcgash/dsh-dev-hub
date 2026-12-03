/**
 * 实施方案（Design Confirmation）纯逻辑：
 * 分级策略、路径安全、规范化边界、规则兜底、Context/评审接线。
 * 这些用例防止“方案确认”退化成一段不可核对的长文本，或把绝对路径写进台账。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

const {
  DESIGN_SCHEMA,
  buildDesignPrompt,
  designBasisHash,
  designCompleteness,
  designDeviation,
  designPolicy,
  designSummary,
  fallbackDesign,
  normalizeDesign,
  recordDesignRevision,
  safeDesignPath,
} = await import('../src/core/design.mjs')
const { buildContext } = await import('../src/core/context.mjs')
const { sanitizeItem } = await import('../src/core/store.mjs')
const { reviewerPrompt, reviewRiskSignals } = await import('../src/core/review.mjs')
const { REVIEWER_ROLES } = await import('../src/shared/workflow.mjs')
const { h } = await import('../src/client/i18n.mjs')
const { verificationBasisHash } = await import('../src/core/verification.mjs')

function plan(overrides = {}) {
  return {
    summary: '给 webhook 加重试',
    steps: ['读 WebhookService', '加重试策略', '补测试'],
    acceptance: ['失败后重试 3 次', '本机自测通过'],
    estimate: { size: 'M', days: 2, confidence: 'medium' },
    modules: ['source'],
    files: ['src/main/java/com/x/source/WebhookService.java'],
    intent: 'feature',
    ...overrides,
  }
}

test('safeDesignPath：拒绝绝对路径/盘符/..，接受仓库内相对路径', () => {
  assert.equal(safeDesignPath('src/a/B.java'), 'src/a/B.java')
  assert.equal(safeDesignPath('./src\\a\\B.java'), 'src/a/B.java')
  assert.equal(safeDesignPath('/tmp/x'), '')
  assert.equal(safeDesignPath('C:\\repo\\x'), '')
  assert.equal(safeDesignPath('../x'), '')
  assert.equal(safeDesignPath('.git/config'), '')
})

test('normalizeDesign：限制数组/长文本，保留确认状态，哈希对时间与备注不敏感', () => {
  const raw = {
    status: 'approved',
    required: true,
    revision: 2,
    summary: ' 推荐方案 ',
    current: '现状',
    options: Array.from({ length: 6 }, (_, index) => ({ id: `o${index}`, title: `方案 ${index}` })),
    recommendedOptionId: 'o4',
    changes: [
      { path: 'src/a.js', action: 'modify', why: '改这里' },
      { path: '/tmp/bad.js', action: 'modify' },
      { path: '../bad.js', action: 'delete' },
    ],
    contracts: [{ kind: 'api', detail: '新增字段', migration: '可空列' }],
    verification: [{ acceptance: 'A1', how: '单测', testPath: 'src/a.test.js' }],
    assumptions: ['对方接口幂等'],
    openQuestions: ['迁移窗口？'],
    nonGoals: ['不改前端'],
    approvedAt: '2026-11-30T00:00:00.000Z',
    approvedBy: 'local-user',
    approvalNote: '先只做同企业',
    revisions: [{ revision: 1, approvedAt: '2026-11-29T00:00:00.000Z', basisHash: 'old', reason: '初版' }],
  }
  const design = normalizeDesign(raw)
  assert.equal(design.status, 'approved')
  assert.equal(design.required, true)
  assert.equal(design.revision, 2)
  assert.equal(design.summary, '推荐方案')
  assert.equal(design.options.length, 3, '备选方案最多 3 个')
  assert.equal(design.recommendedOptionId, 'o4', '推荐项在截断后要能保留')
  assert.equal(design.changes.length, 1, '非仓库内路径不能进入台账')
  assert.equal(design.changes[0].path, 'src/a.js')
  assert.equal(design.approvedBy, 'local-user')
  assert.equal(design.revisions.length, 1)

  const same = normalizeDesign({ ...raw, approvedAt: '2026-12-01T00:00:00.000Z', approvalNote: '不同备注' })
  assert.equal(designBasisHash(design), designBasisHash(same), '确认时间/备注不改变方案语义哈希')
  const changed = normalizeDesign({ ...raw, summary: '换一个方案' })
  assert.notEqual(designBasisHash(design), designBasisHash(changed), '方向变化必须改变指纹')
})

test('designPolicy：分析跳过、S 小改动可选、核心路径/契约/M 必须确认', () => {
  const small = designPolicy({
    plan: plan({ estimate: { size: 'S', days: 0.5 }, files: ['src/a.js'] }),
    files: ['src/a.js'],
    scope: ['src'],
    intent: 'feature',
  })
  assert.equal(small.mode, 'optional')
  assert.equal(small.required, false)

  const core = designPolicy({ plan: plan({ estimate: { size: 'S', days: 0.5 } }), files: ['src/main/java/com/x/controller/A.java'], scope: ['src'] })
  assert.equal(core.mode, 'required')
  assert.match(core.reason, /核心路径/)

  const migration = designPolicy({ plan: plan(), files: ['src/main/resources/db/migration/V1.sql'], scope: ['src'] })
  assert.equal(migration.mode, 'required')
  assert.match(migration.reason, /契约|迁移|文案/)

  const analysis = designPolicy({ plan: plan(), files: ['src/a.js'], scope: ['src'], intent: 'analysis' })
  assert.equal(analysis.mode, 'skipped')
  assert.equal(analysis.required, false)

  assert.equal(designPolicy({ plan: { ...plan(), estimate: {} }, files: [] }).mode, 'required')
})

test('fallbackDesign：规则兜底也给出改动面/验证方式，并标记 degraded', () => {
  const policy = designPolicy({ plan: plan(), files: ['src/main/java/com/x/source/WebhookService.java'], scope: ['src'] })
  const design = fallbackDesign({
    plan: plan(),
    files: ['src/main/java/com/x/source/WebhookService.java'],
    scope: ['src'],
    spec: { nonGoals: ['不改前端'] },
    policy,
  })
  assert.equal(design.degraded, true)
  assert.equal(design.generatedBy, 'rules')
  assert.equal(design.required, true)
  assert.match(design.summary, /给 webhook 加重试/)
  assert.equal(design.changes.length, 1)
  assert.equal(design.changes[0].path, 'src/main/java/com/x/source/WebhookService.java')
  assert.equal(design.verification.length, 2)
  assert.match(design.assumptions.join('\n'), /规则兜底/)

  const normalized = normalizeDesign({ ...design, status: 'approved' })
  assert.equal(normalized.status, 'approved')
  assert.equal(normalized.required, true)
  // 兜底方案也要能被发现“不完整”，界面/门禁据此提醒
  assert.ok(designCompleteness(normalized).missing.includes('缺少回滚方式'))
})

test('buildDesignPrompt：带需求证据、计划与 file:line 要求，输出契约明确', () => {
  const prompt = buildDesignPrompt({
    description: '给 webhook 加重试',
    spec: { problem: '失败后通知丢失', goals: ['自动重试'], acceptance: ['最多 3 次'] },
    recon: { files: [{ path: 'src/main/java/com/x/source/WebhookService.java', why: '命中 retry' }] },
    scope: ['src/main/java/com/x/source'],
    plan: plan(),
    answers: { retry: '3 次' },
    constraints: ['以仓库门禁为准'],
  })
  assert.match(prompt, /WebhookService\.java/)
  assert.match(prompt, /file:line|path:line/)
  assert.match(prompt, /禁止编造|不要编造/)
  assert.match(prompt, /changes/)
  assert.match(prompt, /contracts/)
  assert.match(prompt, /不要派生子代理/)
  assert.match(prompt, /2 分钟内/)

  const fast = buildDesignPrompt({
    description: '给 webhook 加重试',
    spec: { problem: '失败后通知丢失' },
    recon: { files: [{ path: 'src/a.js', why: '命中 retry', matches: [{ line: 20, text: 'retry()' }] }] },
    scope: ['src'],
    plan: { steps: ['a'] },
    noTools: true,
  })
  assert.match(fast, /不能读取文件/)
  assert.match(fast, /L20: retry\(\)/)
  assert.match(prompt, /verification/)
  assert.deepEqual(DESIGN_SCHEMA.required, ['summary', 'changes'])

  const huge = buildDesignPrompt({
    description: 'x'.repeat(50000),
    spec: { goals: Array.from({ length: 50 }, () => '目标'.repeat(500)), acceptance: Array.from({ length: 40 }, () => '验收'.repeat(500)) },
    recon: { files: Array.from({ length: 40 }, (_, index) => ({ path: `src/${index}.js`, why: '命中'.repeat(200) })) },
    scope: Array.from({ length: 40 }, (_, index) => `src/${index}`),
    plan: { steps: Array.from({ length: 60 }, () => '步骤'.repeat(500)), acceptance: Array.from({ length: 40 }, () => '验收'.repeat(500)) },
  })
  assert.ok(huge.length < 30000, `prompt 必须截断，避免外部 CLI 超时（实际 ${huge.length}）`)
})

test('store/context/review：已确认方案进台账、Context Pack 与审核员基线', () => {
  const design = normalizeDesign({
    status: 'approved',
    required: true,
    summary: '在 WebhookService 内加有限重试',
    current: '失败只打日志',
    changes: [{ path: 'src/main/java/com/x/source/WebhookService.java', symbol: 'WebhookService.deliver', action: 'modify' }],
    contracts: [{ kind: 'data', detail: '任务表新增 retry_count 可空列', migration: '迁移脚本' }],
    compatibility: '旧任务按 0 次处理',
    rollback: '回滚代码，保留可空列',
    verification: [{ acceptance: '最多重试 3 次', how: '单测 + 手工 500' }],
    assumptions: ['对方接口幂等'],
    approvedAt: '2026-11-30T00:00:00.000Z',
    approvedBy: 'local-user',
  })
  const item = sanitizeItem({
    id: 'design-flow',
    title: 'webhook 重试',
    goal: '失败后自动重试',
    status: 'developing',
    acceptance: ['最多重试 3 次'],
    scope: ['src/main/java/com/x/source'],
    workflow: {
      entry: 'chat',
      stage: 'develop',
      rootProblem: '失败后通知丢失',
      plan: plan(),
      design,
    },
  }, 'design-flow')
  assert.equal(item.workflow.design.status, 'approved')
  assert.equal(item.workflow.design.changes[0].path, 'src/main/java/com/x/source/WebhookService.java')

  const context = buildContext({
    repoName: 'demo',
    project: { context: {} },
    item,
    profile: {},
    env: {},
    gitInfo: {},
    changes: { changes: [] },
    conventions: { constraints: [] },
    repoProfile: {},
  })
  assert.match(context.prompt, /【已确认实施方案】/)
  assert.match(context.prompt, /WebhookService\.deliver/)
  assert.match(context.prompt, /回滚代码，保留可空列/)

  const prompt = reviewerPrompt({
    item,
    reviewer: { id: 'reviewer-1', label: '审核员 1（方向）', role: 'direction' },
    total: 1,
  })
  assert.match(prompt, /【已确认实施方案（基线）】/)
  assert.match(prompt, /是否与已确认方案一致/)
  assert.match(REVIEWER_ROLES.find((role) => role.id === 'direction').focus, /已确认实施方案/)
})

test('designSummary：确认/跳过都有可读一句话，便于报告与详情页', () => {
  assert.match(designSummary({ status: 'approved', summary: '按 A 方案' }), /按 A 方案/)
  assert.match(designSummary({ status: 'approved', summary: 'A', degraded: true }), /规则兜底/)
  assert.match(designSummary({ status: 'skipped', skipped: { reason: 'S 小改动' } }), /跳过.*S 小改动/)
})

test('PlanCard：方案与计划同卡；无方案时按 required 给出生成入口与失败原因', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { PlanCard } = await import('../src/client/chat.mjs')
  const plan = {
    summary: '给 webhook 加重试',
    steps: ['读 WebhookService', '加重试'],
    acceptance: ['最多 3 次'],
    estimate: { size: 'M', days: 2, confidence: 'medium' },
    files: [],
    modules: [],
  }
  const design = normalizeDesign({
    status: 'pending',
    required: true,
    summary: '在 WebhookService 内加重试',
    current: '失败只打日志',
    changes: [{ path: 'src/main/java/com/x/source/WebhookService.java', action: 'modify', why: '在 deliver 内循环' }],
    compatibility: '旧任务按 0 次处理',
    rollback: '回滚代码',
    verification: [{ how: '单测 + 手工 500' }],
    assumptions: ['对方接口幂等'],
    mode: 'required',
  })
  const html = renderToStaticMarkup(h(PlanCard, {
    plan,
    design,
    designPolicy: { mode: 'required', required: true },
    live: true,
    designNote: '',
  }))
  assert.match(html, /实施方案/)
  assert.match(html, /WebhookService\.java/)
  assert.match(html, /验证方式/)
  assert.match(html, /方案确认备注/)
  assert.match(html, /确认方案并开工|开发计划/)

  const missing = renderToStaticMarkup(h(PlanCard, {
    plan,
    live: true,
    designPolicy: { mode: 'required', required: true },
    designError: 'agent 不可用',
  }))
  assert.match(missing, /生成实施方案/)
  assert.match(missing, /agent 不可用/)

  const degraded = renderToStaticMarkup(h(PlanCard, {
    plan,
    design: normalizeDesign({ status: 'pending', required: true, summary: '规则方案', changes: [{ path: 'src/a.js', action: 'modify' }], degraded: true, mode: 'required' }),
    designPolicy: { mode: 'required', required: true },
    designWarning: '方案生成超时（约 240 秒），已先用规则兜底',
    live: true,
  }))
  assert.match(degraded, /规则兜底/)
  assert.match(degraded, /方案生成超时/)
})

test('designDeviation：未声明/scope 外/测试文档/声明未改都分开列出', () => {
  const design = normalizeDesign({
    status: 'approved',
    required: true,
    summary: '改 WebhookService',
    changes: [
      { path: 'src/main/java/com/x/source/WebhookService.java', action: 'modify' },
      { path: 'src/main/java/com/x/source/RetryPolicy.java', action: 'add' },
    ],
  })
  const files = [
    { path: 'src/main/java/com/x/source/WebhookService.java', inScope: true },
    { path: 'src/main/java/com/x/source/other/Unexpected.java', inScope: true },
    { path: 'src/main/java/com/x/source/WebhookServiceTest.java', inScope: true },
    { path: 'README.md', inScope: true },
  ]
  const deviation = designDeviation({ design, files, scope: ['src/main/java/com/x/source'] })
  assert.equal(deviation.ok, false)
  assert.equal(deviation.status, 'fail')
  assert.equal(deviation.undeclared.length, 1)
  assert.match(deviation.undeclared[0], /Unexpected\.java/)
  assert.ok(deviation.testChanges.some((path) => /Test\.java$/.test(path)), '测试改动单独列出，不当作未声明代码')
  assert.ok(deviation.docChanges.some((path) => path === 'README.md'), '文档改动单独列出')
  assert.match(deviation.missing.join(' '), /RetryPolicy\.java/)

  const clean = designDeviation({
    design,
    files: [
      { path: 'src/main/java/com/x/source/WebhookService.java', inScope: true },
      { path: 'src/main/java/com/x/source/RetryPolicy.java', inScope: true },
    ],
    scope: ['src/main/java/com/x/source'],
  })
  assert.equal(clean.ok, true)
  // 两个声明都存在，没有未声明/未改，因此是 pass
  assert.equal(clean.status, 'pass')

  const out = designDeviation({
    design,
    files: [
      { path: 'src/main/java/com/x/source/WebhookService.java', inScope: true },
      { path: 'src/main/java/com/other/Out.java', inScope: false },
    ],
  })
  assert.equal(out.ok, false)
  assert.ok(out.outOfScope.includes('src/main/java/com/other/Out.java'))

  const skipped = designDeviation({ design: { ...design, status: 'skipped' }, files })
  assert.equal(skipped.status, 'skipped')

  const notStarted = designDeviation({ design, files: [] })
  assert.equal(notStarted.status, 'pass', '还没开始改时不能把声明当成未改偏离')
  assert.equal(notStarted.reason, '还没有实际改动')
})

test('recordDesignRevision：revision+1、保留变更记录；测试基线随方案变化', () => {
  const design = normalizeDesign({
    status: 'approved',
    required: true,
    revision: 1,
    summary: '方案 A',
    changes: [{ path: 'src/a.js', action: 'modify' }],
    approvedAt: '2026-11-30T00:00:00.000Z',
    approvedBy: 'local-user',
  })
  const revised = recordDesignRevision(design, { reason: '发现需要兼容旧字段', note: '先加可空列' })
  assert.equal(revised.revision, 2)
  assert.equal(revised.approvedBy, 'local-user')
  assert.equal(revised.revisions.at(-1).reason, '发现需要兼容旧字段')
  assert.equal(revised.revisions.at(-1).revision, 2)
  assert.equal(revised.basisHash, design.basisHash, '只登记变更、正文未变时语义指纹不变')

  const item = sanitizeItem({
    id: 'revision-flow',
    title: '改方案',
    goal: 'g',
    status: 'developing',
    acceptance: ['a'],
    scope: ['src'],
    workflow: { design: revised, plan: { summary: 'p', steps: ['s'], estimate: {} } },
  }, 'revision-flow')
  const before = verificationBasisHash(sanitizeItem({
    id: 'revision-flow',
    title: '改方案', goal: 'g', status: 'developing', acceptance: ['a'], scope: ['src'],
    workflow: { design, plan: { summary: 'p', steps: ['s'], estimate: {} } },
  }, 'revision-flow'))
  const after = verificationBasisHash(item)
  assert.notEqual(before, after, '方案 revision 变化必须让旧测试结论过期')
})


test('评审：方案偏离进入提示词与风险信号，但不自动判定失败', () => {
  const design = normalizeDesign({
    status: 'approved',
    required: true,
    summary: '按 A 方案改 WebhookService',
    changes: [{ path: 'src/main/java/com/x/source/WebhookService.java', action: 'modify' }],
    approvedAt: '2026-11-30T00:00:00.000Z',
  })
  const item = sanitizeItem({
    id: 'deviation-review',
    title: 'webhook 重试',
    goal: 'g',
    status: 'developing',
    acceptance: ['a'],
    scope: ['src'],
    workflow: { design, plan: { summary: 'p', steps: ['s'], estimate: { size: 'M', days: 2 } } },
  }, 'deviation-review')
  const deviation = designDeviation({
    design,
    files: [
      { path: 'src/main/java/com/x/source/WebhookService.java', inScope: true },
      { path: 'src/main/java/com/x/source/Other.java', inScope: true },
    ],
  })
  const prompt = reviewerPrompt({
    item,
    reviewer: { id: 'reviewer-1', label: '审核员 1（方向）', role: 'direction' },
    files: { files: [{ path: 'src/main/java/com/x/source/WebhookService.java', inScope: true }, { path: 'src/main/java/com/x/source/Other.java', inScope: true }] },
    designDeviation: deviation,
    total: 1,
  })
  assert.match(prompt, /【方案偏离（机器统计，不是最终结论）】/)
  assert.match(prompt, /Other\.java/)
  assert.match(prompt, /通过前要在结论里逐项说明/)

  const signals = reviewRiskSignals(item, { designDeviation: deviation })
  assert.ok(signals.some((signal) => signal.id === 'design-deviation'), '偏离要抬升评审深度')
})
