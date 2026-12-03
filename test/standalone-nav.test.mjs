import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { h } from '../src/client/i18n.mjs'
import { StandaloneSidebar } from '../src/client/standalone-sidebar.mjs'

test('独立版侧栏：需求 → 工作流 → 会话 → 设置，标签不再用“需求澄清/流程”', () => {
  const html = renderToStaticMarkup(h(StandaloneSidebar, {
    state: {
      profile: { repoCards: [{ path: '/tmp/a', name: 'a' }] },
      repo: { path: '/tmp/a' },
      items: [{ id: 'flow-1', title: '定位超时根因', status: 'done' }],
    },
    tab: 'clarify',
    onTab() {}, onSelectTarget() {}, onNewProject() {}, onManageProjects() {},
    counts: { flows: 1, sessions: 0 },
  }))
  assert.match(html, />需求</)
  assert.match(html, />工作流</)
  assert.match(html, />会话</)
  assert.match(html, />设置</)
  assert.doesNotMatch(html, />需求澄清</)
  const order = ['需求', '工作流', '会话', '设置'].map((label) => html.indexOf(`>${label}<`))
  assert.ok(order.every((index) => index > 0))
  assert.deepEqual([...order].sort((a, b) => a - b), order, '导航顺序必须是 需求 → 工作流 → 会话 → 设置')
  assert.match(html, /title="1 个进行中\/待处理的工作流"/, '工作流徽标要说明含义，不能只留一个裸数字')
  // 三级菜单：项目 → 工作流 → 具体流程条目
  assert.match(html, />定位超时根因</)
  assert.match(html, /title="定位超时根因 · 已完成"/)

  const empty = renderToStaticMarkup(h(StandaloneSidebar, {
    state: { profile: { repoCards: [{ path: '/tmp/a', name: 'a' }] }, repo: { path: '/tmp/a' } },
    tab: 'flows',
    onTab() {}, onSelectTarget() {}, onNewProject() {}, onManageProjects() {},
    counts: { flows: 0, sessions: 0 },
  }))
  assert.doesNotMatch(empty, /个进行中\/待处理的工作流/, '没有进行中工作流时不显示徽标')
})

test('插件页签与独立版一致：需求 → 工作流 → 会话 → 设置', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../src/client/index.mjs', import.meta.url), 'utf8')
  assert.match(index, /value: 'clarify', label: '需求'/)
  assert.match(index, /value: 'flows', label: '工作流'/)
  const start = index.lastIndexOf('options: [')
  const options = index.slice(start, index.indexOf(']),', start))
  const order = ['clarify', 'flows', 'sessions', 'settings'].map((id) => options.indexOf(`value: '${id}'`))
  assert.ok(order.every((position) => position > 0))
  assert.deepEqual([...order].sort((a, b) => a - b), order, '页签顺序必须是 需求 → 工作流 → 会话 → 设置')
})


test('侧栏工作流徽标只统计未完成流程，不含已完成', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../src/client/index.mjs', import.meta.url), 'utf8')
  assert.match(index, /String\(item\?\.status \?\? ''\) !== 'done'/)
})

test('侧栏三级工作流：点条目打开详情，点工作流回列表', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../src/client/index.mjs', import.meta.url), 'utf8')
  assert.match(index, /activeFlowId: openFlow\?\.id \?\? null/)
  assert.match(index, /onOpenFlow: \(id\) => \{/)
  assert.match(index, /if \(next === 'flows'\) \{[\s\S]{0,120}setOpenFlow\(null\)[\s\S]{0,120}setHomeNonce/)
  assert.match(index, /setOpenFlow\(\{ id, nonce: Date\.now\(\) \}\)/)
})
