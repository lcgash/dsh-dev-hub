import assert from 'node:assert/strict'
import test from 'node:test'

const { isPickerCancel, pickerFailureKind } = await import('../src/core/pick-directory.mjs')

test('目录选择器取消：macOS osascript / -128 / 常见取消文案都识别为取消', () => {
  assert.equal(isPickerCancel({ code: 1, stderr: 'execution error: 用户已取消。 (-128)' }), true)
  assert.equal(isPickerCancel({ code: -128 }), true)
  assert.equal(isPickerCancel({ message: 'User canceled' }), true)
  assert.equal(isPickerCancel({ message: 'User cancelled' }), true)
  assert.equal(isPickerCancel({ stderr: 'some other failure' }), false)
  assert.equal(isPickerCancel(null), false)
})

test('Linux 选择器失败分类：未安装继续找下一个，取消停止，其它算错误', () => {
  assert.equal(pickerFailureKind({ code: 'ENOENT' }), 'missing')
  assert.equal(pickerFailureKind({ code: 1 }), 'canceled')
  assert.equal(pickerFailureKind({ code: 1, stderr: '用户已取消' }), 'canceled')
  assert.equal(pickerFailureKind({ code: 2, stderr: 'cannot open display' }), 'error')
})
