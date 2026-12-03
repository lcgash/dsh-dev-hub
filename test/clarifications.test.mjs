import assert from 'node:assert/strict'
import test from 'node:test'

const store = await import('../src/client/chat-store.mjs')
const { clarificationCards } = await import('../src/client/clarifications.mjs')

const REPO = '/tmp/devhub-clarify-workspace-test'

test('需求澄清工作区：把 chat store 中的草稿投影成可管理卡片', () => {
  store.clearChat(REPO, 'new')
  const first = store.startNewChat(REPO, '旧对话', 'new')
  store.saveChat(REPO, first.id, {
    messages: [{ role: 'user', text: '给 Webhook 加重试' }, { role: 'assistant', text: '先确认失败边界' }],
    pending: { messageId: 'm1', description: '给 Webhook 加重试' },
    clarify: { round: 2, ready: false },
  }, 'new')
  const second = store.startNewChat(REPO, '新需求', 'new')
  store.saveChat(REPO, second.id, {
    messages: [{ role: 'user', text: '计划已经出来的需求' }],
    pendingPlan: { id: 'm2', plan: { steps: ['a'] } },
  }, 'new')

  const cards = clarificationCards(REPO)
  assert.equal(cards.length, 2)
  const planned = cards.find((card) => card.id === second.id)
  assert.equal(planned.status.label, '计划待确认')
  assert.equal(planned.hasPlan, true)
  const draft = cards.find((card) => card.id === first.id)
  assert.match(draft.status.label, /待确认|澄清/)
  assert.match(draft.lastText, /Webhook/)

  store.deleteChat(REPO, first.id, 'new')
  assert.equal(clarificationCards(REPO).length, 1)
  store.clearChat(REPO, 'new')
})

test('已创建流程的澄清卡按流程真实阶段显示，而不是永远停在「已进入开发」', () => {
  store.clearChat(REPO, 'new')
  const chat = store.startNewChat(REPO, '已开工需求', 'new')
  store.saveChat(REPO, chat.id, {
    messages: [{ role: 'user', text: '已开工的需求' }],
    pendingPlan: { id: 'p1', plan: { steps: ['a'] } },
    flowId: 'flow-done',
  }, 'new')
  // 流程已经完成：不能再显示「已进入开发」
  const done = clarificationCards(REPO, [{ id: 'flow-done', title: '已开工需求', status: 'done', stage: 'done' }])
  assert.equal(done[0].flowId, 'flow-done')
  assert.equal(done[0].status.label, '已完成')

  // 开发中 / 评审中 / 测试验证 也要显示对应阶段
  const developing = clarificationCards(REPO, [{ id: 'flow-done', title: '已开工需求', status: 'developing', stage: 'develop' }])
  assert.equal(developing[0].status.label, '开发中')
  const reviewing = clarificationCards(REPO, [{ id: 'flow-done', title: '已开工需求', status: 'reviewing', stage: 'review', reviewState: 'pending' }])
  assert.equal(reviewing[0].status.label, '评审中')
  const verifying = clarificationCards(REPO, [{ id: 'flow-done', title: '已开工需求', status: 'verifying', stage: 'verify' }])
  assert.equal(verifying[0].status.label, '测试验证')

  // 旧对话没有 flowId，只能按标题匹配：状态也必须跟着流程阶段走
  const legacy = store.startNewChat(REPO, '旧对话', 'new')
  store.saveChat(REPO, legacy.id, { messages: [{ role: 'user', text: '旧对话' }], pendingPlan: { id: 'p2', plan: {} } }, 'new')
  const legacyCards = clarificationCards(REPO, [{ id: 'flow-old', title: '旧对话', status: 'done', stage: 'done' }])
  assert.equal(legacyCards.find((card) => card.id === legacy.id).status.label, '已完成')
  store.clearChat(REPO, 'new')
})
