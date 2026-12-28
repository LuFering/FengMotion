import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isInternalAssistantLink } from '../src/features/chat/model/assistantLink.ts'

test('内部技能与已清理工作副本链接只保留标签', () => {
  assert.equal(isInternalAssistantLink('/tmp/fengmotion-scene-edit-123/.fengmotion/skills/skill/SKILL.md'), true)
  assert.equal(isInternalAssistantLink('.fengmotion/skills/music/SKILL.md'), true)
  assert.equal(isInternalAssistantLink('/tmp/fengmotion-scene-edit-123/src/index.tsx'), true)
  assert.equal(isInternalAssistantLink('/renders/video-v2.mp4'), false)
  assert.equal(isInternalAssistantLink('https://github.com/example/repo/blob/main/.fengmotion/skills/demo/SKILL.md'), false)
  assert.equal(isInternalAssistantLink(undefined), false)
})
