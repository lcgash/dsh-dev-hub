import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { h } from '../src/client/i18n.mjs'
import { StandaloneProjectModal } from '../src/client/standalone-sidebar.mjs'

test('独立版新增项目：单库/多库两种模式与文件夹选择入口都在', () => {
  const html = renderToStaticMarkup(h(StandaloneProjectModal, {
    state: { profile: { repoCards: [{ path: '/tmp/a', name: 'a', exists: true }] } },
    onDone() {}, onClose() {},
  }))
  assert.match(html, /单库项目/)
  assert.match(html, /多库项目/)
  assert.match(html, /选择文件夹/)
})
