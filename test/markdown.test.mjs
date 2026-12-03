import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { MarkdownView } = await import('../src/client/markdown.mjs')

test('Markdown 渲染：标题/粗体/行内代码/列表/引用/代码块/表格/分隔线', () => {
  const markdown = [
    '# 分析结论',
    '',
    '## 3.6 取证优先级',
    '',
    '这是 **加粗**、*斜体*、`inline code` 和 [链接](https://example.com)。',
    '',
    '- 第一项',
    '- 第二项',
    '',
    '1. 有序一',
    '2. 有序二',
    '',
    '> 引用一段结论',
    '',
    '```java',
    'int a = 1; // **不是粗体**',
    '```',
    '',
    '| 列 A | 列 B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '---',
  ].join('\n')
  const html = renderToStaticMarkup(createElement(MarkdownView, { text: markdown }))
  assert.match(html, /<h1[^>]*>分析结论<\/h1>/)
  assert.match(html, /<h2[^>]*>3\.6 取证优先级<\/h2>/)
  assert.match(html, /<strong>加粗<\/strong>/)
  assert.match(html, /<em>斜体<\/em>/)
  assert.match(html, /<code[^>]*>inline code<\/code>/)
  assert.match(html, /<a[^>]*href="https:\/\/example\.com"/)
  assert.match(html, /<ul[^>]*>[\s\S]*<li[^>]*>第一项<\/li>/)
  assert.match(html, /<ol[^>]*>[\s\S]*<li[^>]*>有序一<\/li>/)
  assert.match(html, /<blockquote[^>]*>[\s\S]*引用一段结论/)
  assert.match(html, /<pre[^>]*>[\s\S]*int a = 1; \/\/ \*\*不是粗体\*\*/)
  assert.match(html, /<table[^>]*>[\s\S]*<th[^>]*>列 A<\/th>/)
  assert.match(html, /<hr/)
})

test('Markdown 安全：原始 HTML 被转义，javascript: 链接不当成链接', () => {
  const html = renderToStaticMarkup(createElement(MarkdownView, {
    text: ['# <script>alert(1)</script>', '', '[bad](javascript:alert(1))'].join('\n'),
  }))
  assert.doesNotMatch(html, /<script>/)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<a[^>]*href="javascript:/)
  assert.match(html, /bad/)
})
