import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* J1-5：附件用途「仅参考」切换（首页 / 对话 / 工作台共用口径）。 */

let server, m, req
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/chat/model/uploadPurpose.ts')
  req = await server.ssrLoadModule('/src/features/chat/model/sendRequest.ts')
})
after(async () => { await server?.close() })

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('缺省用途：音频 = 用作音频，图片/视频 = 用于画面', () => {
  assert.equal(m.defaultUploadPurpose('audio/mpeg'), 'audio')
  assert.equal(m.defaultUploadPurpose('image/png'), 'visual')
  assert.equal(m.defaultUploadPurpose('video/mp4'), 'visual')
  assert.equal(m.defaultUploadPurpose(undefined), 'visual')
})

test('生效用途：选过仅参考就尊重；与类型不符的旧值回到缺省', () => {
  assert.equal(m.effectiveUploadPurpose('audio/wav', 'reference'), 'reference')
  assert.equal(m.effectiveUploadPurpose('image/png', 'audio'), 'visual')
  assert.equal(m.effectiveUploadPurpose('audio/mpeg', 'visual'), 'audio')
  assert.equal(m.effectiveUploadPurpose('video/webm', undefined), 'visual')
})

test('下拉只给两项：缺省用途 + 仅参考（图片不出现「用作音频」，音频不出现「用于画面」）', () => {
  assert.deepEqual(m.uploadPurposeOptions('image/png').map((o) => o.value), ['visual', 'reference'])
  assert.deepEqual(m.uploadPurposeOptions('audio/mpeg').map((o) => o.value), ['audio', 'reference'])
  assert.deepEqual(m.uploadPurposeOptions('audio/mpeg').map((o) => o.label), ['用作音频', '仅参考'])
})

test('发送口径：purpose=reference 的上传随请求带 reference，其余按缺省', () => {
  const refs = req.uploadReferencesOf([
    { name: 'a.png', size: 1, kind: 'image', fileId: 'f1', mimeType: 'image/png', purpose: 'reference' },
    { name: 'b.mp3', size: 1, kind: 'file', fileId: 'f2', mimeType: 'audio/mpeg' },
    { name: 'c.mp4', size: 1, kind: 'video', fileId: 'f3', mimeType: 'video/mp4' },
  ])
  assert.deepEqual(refs.map((r) => r.purpose), ['reference', 'audio', 'visual'])
})

test('结构：首页与工作台输入框都接了 UploadPurposeSelect，首页交接带上用途', () => {
  assert.match(src('features/home/components/HomeComposer.tsx'), /<UploadPurposeSelect/)
  assert.match(src('features/chat/components/ComposerAttachments.tsx'), /<UploadPurposeSelect/)
  assert.match(src('features/workbench/components/rightpanel/ReferenceChips.tsx'), /<UploadPurposeSelect/)
  assert.match(src('features/workbench/components/RightPanel.tsx'), /addUploadItems\(transfer\.files\.map\(\(item\) => \(\{ file: item\.file, purpose: item\.purpose \}\)\)\)/)
  assert.match(src('features/workbench/hooks/rightpanel/useWorkbenchUploads.ts'), /const purpose = item\.purpose \?\? uploadPurposeOf/)
  assert.match(src('features/home/Home.tsx'), /\(\{ file, kind, purpose \}\)/)
  assert.match(src('features/workbench/components/console/WorkbenchConsole.tsx'), /onUpdateReference=/)
})
