/**
 * DevHub 的 macOS 视觉 token。
 *
 * 独立版在 index.html 里也写了一份同样的变量；DSH 插件没有自己的 HTML 壳，
 * 因此由客户端入口注入一次 :root 变量，让两种宿主共享同一套视觉。
 * 只注入 --devhub-*，不覆盖 DSH 自己的 --dsw-alias-* 品牌变量。
 */
export const DEVHUB_THEME_ID = 'devhub-macos-theme'

const LIGHT = `
  --devhub-brand: #0a84ff;
  --devhub-brand-hover: #3395ff;
  --devhub-brand-active: #0066cc;
  --devhub-brand-soft: rgba(10, 132, 255, .10);
  --devhub-brand-border: rgba(10, 132, 255, .30);
  --devhub-bg: #f5f5f7;
  --devhub-surface: #ffffff;
  --devhub-surface-2: #f2f2f7;
  --devhub-border: rgba(60, 60, 67, .12);
  --devhub-border-soft: rgba(60, 60, 67, .08);
  --devhub-text: #1d1d1f;
  --devhub-text-2: #6e6e73;
  --devhub-sidebar: rgba(246, 246, 248, .78);
  --devhub-sidebar-border: rgba(60, 60, 67, .10);
  --devhub-sidebar-active: rgba(10, 132, 255, .13);
  --devhub-toolbar: rgba(255, 255, 255, .72);
  --devhub-toolbar-blur: blur(24px) saturate(180%);
  --devhub-r-sm: 8px;
  --devhub-r-base: 10px;
  --devhub-r-lg: 16px;
  --devhub-line-height: 1.55;
  --devhub-header-height: 56px;
  --devhub-header-padding: 10px 28px;
  --devhub-page-padding: 22px 28px 28px;
  --devhub-title-tracking: -0.02em;
  --devhub-card-border: rgba(60, 60, 67, .10);
  --devhub-card-shadow: 0 1px 2px rgba(0, 0, 0, .03), 0 12px 32px -16px rgba(0, 0, 0, .18);
  --devhub-shadow-card: 0 1px 2px rgba(0, 0, 0, .03), 0 12px 32px -16px rgba(0, 0, 0, .18);
  --devhub-shadow-hover: 0 1px 2px rgba(0, 0, 0, .04), 0 18px 44px -18px rgba(0, 0, 0, .24);
  --devhub-shadow-modal: 0 28px 80px rgba(0, 0, 0, .22), 0 2px 8px rgba(0, 0, 0, .06);
  --devhub-font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "Helvetica Neue", sans-serif;
`

const DARK = `
  --devhub-bg: #1c1c1e;
  --devhub-surface: #2c2c2e;
  --devhub-surface-2: #242426;
  --devhub-border: rgba(255, 255, 255, .16);
  --devhub-border-soft: rgba(255, 255, 255, .10);
  --devhub-text: #f5f5f7;
  --devhub-text-2: #aeaeb2;
  --devhub-sidebar: rgba(28, 28, 30, .72);
  --devhub-sidebar-border: rgba(255, 255, 255, .12);
  --devhub-sidebar-active: rgba(10, 132, 255, .22);
  --devhub-toolbar: rgba(28, 28, 30, .72);
  --devhub-card-border: rgba(255, 255, 255, .12);
  --devhub-card-shadow: 0 1px 2px rgba(0, 0, 0, .3), 0 12px 32px -16px rgba(0, 0, 0, .6);
  --devhub-shadow-card: 0 1px 2px rgba(0, 0, 0, .3), 0 12px 32px -16px rgba(0, 0, 0, .6);
  --devhub-shadow-hover: 0 1px 2px rgba(0, 0, 0, .35), 0 18px 44px -18px rgba(0, 0, 0, .7);
  --devhub-shadow-modal: 0 28px 80px rgba(0, 0, 0, .65), 0 2px 8px rgba(0, 0, 0, .4);
`

export const DEVHUB_THEME_CSS = `:root { color-scheme: light dark; ${LIGHT} }\n@media (prefers-color-scheme: dark) { :root { ${DARK} } }`

/** 只在 DSH 客户端入口调用；独立版已由 index.html 定义同源变量。 */
export function installDevHubTheme() {
  if (typeof document === 'undefined') return null
  const existing = document.getElementById(DEVHUB_THEME_ID)
  if (existing) return existing
  const style = document.createElement('style')
  style.id = DEVHUB_THEME_ID
  style.textContent = DEVHUB_THEME_CSS
  document.head.appendChild(style)
  return style
}
