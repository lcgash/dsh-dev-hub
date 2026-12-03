/**
 * 轻量 Markdown 渲染：给流程产出（分析报告/技术方案）在线预览用。
 *
 * 为什么不用第三方库：
 * - 只服务工作站自己的报告，不需要完整 CommonMark；
 * - 用 React 元素渲染而不是注入 HTML，报告里的 <script>/事件属性天然被转义；
 * - 不经过 i18n 的 h 工厂，报告正文是数据，不能被界面词典误翻。
 */
import { createElement as h } from 'react'
import { T } from './common.mjs'

const MAX_DEPTH = 5

const S = {
  root: { fontSize: T.font.base, lineHeight: 1.75, color: T.text, overflowWrap: 'anywhere', wordBreak: 'break-word' },
  h1: { margin: '18px 0 10px', fontSize: 22, lineHeight: 1.4, fontWeight: 700, color: T.text },
  h2: { margin: '18px 0 8px', fontSize: 18, lineHeight: 1.45, fontWeight: 650, color: T.text },
  h3: { margin: '16px 0 6px', fontSize: 16, lineHeight: 1.5, fontWeight: 650, color: T.text },
  h4: { margin: '14px 0 6px', fontSize: 15, lineHeight: 1.5, fontWeight: 600, color: T.text },
  h5: { margin: '12px 0 4px', fontSize: 14, lineHeight: 1.5, fontWeight: 600, color: T.text },
  h6: { margin: '12px 0 4px', fontSize: 13, lineHeight: 1.5, fontWeight: 600, color: T.text2 },
  p: { margin: '8px 0', lineHeight: 1.8, whiteSpace: 'pre-wrap' },
  ul: { margin: '6px 0', paddingLeft: 22 },
  ol: { margin: '6px 0', paddingLeft: 22 },
  li: { margin: '2px 0', lineHeight: 1.75 },
  pre: {
    margin: '10px 0',
    padding: '10px 12px',
    maxHeight: '60vh',
    overflow: 'auto',
    border: `1px solid ${T.borderSoft}`,
    borderRadius: T.rSm,
    background: T.surface2,
    fontFamily: T.mono,
    fontSize: T.font.sm,
    lineHeight: 1.6,
    whiteSpace: 'pre',
  },
  code: {
    fontFamily: T.mono,
    fontSize: '0.92em',
    padding: '1px 4px',
    borderRadius: 4,
    background: T.surface2,
    color: T.text,
  },
  blockquote: {
    margin: '10px 0',
    padding: '8px 12px',
    borderLeft: `3px solid ${T.brand}`,
    background: T.surface2,
    color: T.text2,
    borderRadius: `0 ${T.rSm} ${T.rSm} 0`,
  },
  hr: { border: 'none', borderTop: `1px solid ${T.borderSoft}`, margin: '16px 0' },
  table: { width: '100%', borderCollapse: 'collapse', margin: '10px 0', fontSize: T.font.sm, lineHeight: 1.6 },
  th: { border: `1px solid ${T.borderSoft}`, background: T.surface2, padding: '6px 10px', textAlign: 'left', fontWeight: 600 },
  td: { border: `1px solid ${T.borderSoft}`, padding: '6px 10px', verticalAlign: 'top' },
  link: { color: T.brand, textDecoration: 'underline' },
}

function safeHref(url) {
  const value = String(url ?? '').trim()
  if (/^(https?:|mailto:)/i.test(value)) return value
  return null
}

/** 行内 Markdown：粗体/斜体/删除线/行内代码/链接。全部用 React 元素，不注入 HTML。 */
function inline(text, keyPrefix = '') {
  const source = String(text ?? '')
  const pattern = /(`[^`]*`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*]+\*)|(_[^_]+_)|(~~[^~]+~~)|(\[[^\]]+\]\([^)]+\))/
  const out = []
  let last = 0
  let match
  let index = 0
  while ((match = pattern.exec(source.slice(last)) ) !== null) {
    const start = last + match.index
    if (start > last) out.push(source.slice(last, start))
    const token = match[0]
    const key = `${keyPrefix}i${index}`
    if (token.startsWith('`')) {
      out.push(h('code', { key, style: S.code }, token.slice(1, -1)))
    } else if (token.startsWith('**') || token.startsWith('__')) {
      out.push(h('strong', { key }, inline(token.slice(2, -2), `${key}-`)))
    } else if (token.startsWith('~~')) {
      out.push(h('del', { key }, inline(token.slice(2, -2), `${key}-`)))
    } else if (token.startsWith('*') || token.startsWith('_')) {
      out.push(h('em', { key }, inline(token.slice(1, -1), `${key}-`)))
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      const href = link ? safeHref(link[2]) : null
      if (link && href) {
        out.push(h('a', {
          key,
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: S.link,
        }, inline(link[1], `${key}-`)))
      } else {
        out.push(token)
      }
    }
    last = start + token.length
    index += 1
  }
  if (last < source.length) out.push(source.slice(last))
  return out.length ? out : ['']
}

function splitRow(line) {
  const text = String(line ?? '').trim().replace(/^\|/, '').replace(/\|$/, '')
  return text.split('|').map((cell) => cell.trim())
}

function isTableSeparator(line) {
  const cells = splitRow(line)
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell))
}

function renderTable(lines, key) {
  const header = splitRow(lines[0])
  const rows = lines.slice(2).map((line) => splitRow(line))
  return h('table', { key, style: S.table },
    h('thead', null, h('tr', null, header.map((cell, index) => h('th', { key: `h${index}`, style: S.th }, inline(cell, `h${index}-`))))),
    h('tbody', null, rows.map((row, rowIndex) => h('tr', { key: `r${rowIndex}` },
      header.map((_, cellIndex) => h('td', { key: `c${cellIndex}`, style: S.td }, inline(row[cellIndex] ?? '', `r${rowIndex}c${cellIndex}-`)))))),
  )
}

function blockStarts(line) {
  const text = String(line ?? '')
  return /^```/.test(text)
    || /^\s*#{1,6}\s+/.test(text)
    || /^\s*>\s?/.test(text)
    || /^\s*(\-|\*|\+)\s+/.test(text)
    || /^\s*\d+[.)]\s+/.test(text)
    || /^(---|\*\*\*|___)\s*$/.test(text.trim())
    || (text.includes('|') && isTableSeparator(text))
}

/** 解析 block 结构，返回 React 元素数组。 */
function renderBlocks(text, depth = 0) {
  if (depth > MAX_DEPTH) return [h('pre', { key: 'deep', style: S.pre }, String(text ?? ''))]
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
  const nodes = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { index += 1; continue }
    const key = `b${depth}-${index}`

    // 代码块
    if (/^```/.test(line)) {
      const language = line.replace(/^```/, '').trim()
      const body = []
      index += 1
      while (index < lines.length && !/^```/.test(lines[index])) { body.push(lines[index]); index += 1 }
      if (index < lines.length) index += 1
      nodes.push(h('pre', { key, style: S.pre },
        language ? h('div', { style: { marginBottom: 6, color: T.text4, fontSize: T.font.xs, fontFamily: T.mono } }, language) : null,
        body.join('\n')))
      continue
    }

    // 标题
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = Math.min(6, heading[1].length)
      nodes.push(h(`h${level}`, { key, style: S[`h${level}`] }, inline(heading[2], `${key}-`)))
      index += 1
      continue
    }

    // 水平分隔线
    if (/^(---|\*\*\*|___)\s*$/.test(line.trim())) {
      nodes.push(h('hr', { key, style: S.hr }))
      index += 1
      continue
    }

    // 表格
    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const tableLines = [line, lines[index + 1]]
      index += 2
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        tableLines.push(lines[index]); index += 1
      }
      nodes.push(renderTable(tableLines, key))
      continue
    }

    // 引用：连续 > 行，内部继续按 block 渲染
    if (/^\s*>\s?/.test(line)) {
      const quote = []
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ''))
        index += 1
      }
      nodes.push(h('blockquote', { key, style: S.blockquote }, renderBlocks(quote.join('\n'), depth + 1)))
      continue
    }

    // 列表：支持 -/*/+ 与 1. 2.，缩进用额外 padding 表达层级
    const firstList = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line)
    if (firstList) {
      const ordered = /\d/.test(firstList[2])
      const items = []
      while (index < lines.length) {
        const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[index])
        if (!item) break
        const level = Math.min(4, Math.floor(item[1].replace(/\t/g, '  ').length / 2))
        items.push({ level, text: item[3] })
        index += 1
        // 缩进的续行并入当前条目
        while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !/^(\s*)([-*+]|\d+[.)])\s+/.test(lines[index])) {
          items[items.length - 1].text += `\n${lines[index].trim()}`
          index += 1
        }
      }
      const listStyle = ordered ? S.ol : S.ul
      nodes.push(h(ordered ? 'ol' : 'ul', { key, style: listStyle },
        items.map((item, itemIndex) => h('li', {
          key: `${key}-${itemIndex}`,
          style: { ...S.li, marginLeft: item.level * 16 },
        }, inline(item.text, `${key}-${itemIndex}-`)))))
      continue
    }

    // 普通段落：连续非空且不是新 block 的行
    const paragraph = [line]
    index += 1
    while (index < lines.length && lines[index].trim() && !blockStarts(lines[index])) {
      paragraph.push(lines[index])
      index += 1
    }
    nodes.push(h('p', { key, style: S.p }, inline(paragraph.join('\n'), `${key}-`)))
  }
  return nodes
}

/** 报告 Markdown 视图；style 可覆盖外层（比如弹窗里限制高度）。 */
export function MarkdownView({ text, style }) {
  return h('div', { style: { ...S.root, ...(style ?? {}) } }, renderBlocks(text))
}

export { renderBlocks, inline }
