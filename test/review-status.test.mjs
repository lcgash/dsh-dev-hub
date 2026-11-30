import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { h } from '../src/client/i18n.mjs'
import { ItemEditor } from '../src/client/index.mjs'
import { sanitizeItem } from '../src/core/store.mjs'

test('评审中：外部引擎没有子会话时也明确显示运行状态，不出现「审核会话：—」', () => {
  const started = new Date(Date.now() - 42_000).toISOString()
  const item = sanitizeItem({
    id: 'review-pending-external',
    title: '外部审核运行中',
    status: 'reviewing',
    goal: '验证评审状态',
    acceptance: ['能看到运行中'],
    scope: ['src'],
    tasks: [{ text: '开发完成', done: true }],
    session: { id: 's1', engine: 'claude', external: true, boundAt: started },
    workflow: {
      stage: 'review',
      intent: 'feature',
      reviewEnabled: true,
      plan: { summary: '验证', steps: ['读代码'], estimate: { size: 'M', days: 1 } },
      tests: { local: { status: 'not_run' }, environment: { status: 'not_run' } },
      review: {
        status: 'pending',
        round: 1,
        dispatchedAt: started,
        reviewers: [
          { id: 'reviewer-1', label: '审核员 1（方向）', role: 'direction', status: 'pending', source: 'agent', engine: 'claude', external: true, dispatchedAt: started, sessionId: '' },
          { id: 'reviewer-2', label: '审核员 2（正确性）', role: 'correctness', status: 'pending', source: 'agent', engine: 'claude', external: true, dispatchedAt: started, sessionId: '' },
        ],
      },
    },
  })
  const html = renderToStaticMarkup(h(ItemEditor, {
    item,
    initialTab: 'review',
    ctx: { get: () => undefined },
    pendingQuestions: [], pendingApprovals: [],
    onBack() {}, onSaved() {}, onContext() {}, onStarted() {}, onLaunch() {}, onOpenSession() {}, onUnbindSession() {},
  }))
  assert.match(html, /评审进行中/)
  assert.match(html, /Claude Code 一次性评审会话/)
  assert.match(html, /评审方式：Claude Code 一次性会话/)
  assert.match(html, /已运行 /)
  assert.doesNotMatch(html, /审核会话：—/)
})
