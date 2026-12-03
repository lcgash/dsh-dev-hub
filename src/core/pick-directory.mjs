/**
 * 原生目录选择器的取消判定（纯逻辑，便于跨平台测试）。
 *
 * 系统对话框“用户点了取消”不是故障：
 * - macOS osascript 会以退出码 1 结束，并在 stderr 里带 `(-128)` / `用户已取消`；
 * - Linux zenity/kdialog 取消也返回非 0；
 * - Windows PowerShell 取消通常返回空 stdout。
 * 这些情况应返回 `canceled`，界面保持安静；只有真正的执行错误才报错。
 */

export function isPickerCancel(error) {
  if (!error) return false
  const text = [error.stderr, error.stdout, error.message, error.reason].filter(Boolean).join('\n')
  if (error.code === -128) return true
  return /\(-128\)/.test(text) || /用户已取消|用户取消|User canceled|User cancelled|user cancelled/i.test(text)
}

/**
 * Linux 选择器的失败分类：
 * - ENOENT：这个选择器没装，换下一个；
 * - 退出码 1 / 取消文案：用户取消，直接结束（不要再弹第二个对话框）；
 * - 其它：执行错误，继续尝试下一个（最后没有可用选择器再统一报错）。
 */
export function pickerFailureKind(error) {
  if (!error) return 'error'
  if (error.code === 'ENOENT') return 'missing'
  if (error.code === 1 || isPickerCancel(error)) return 'canceled'
  return 'error'
}
