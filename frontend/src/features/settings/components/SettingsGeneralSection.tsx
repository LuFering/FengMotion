import { CloseBehavior, TaskNotifications } from './DesktopSettings'
import { notifyCompletion } from '../model/notifications'
import { useEffect, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Row, Seg, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { FOLLOW_UP_OPTIONS, SEND_KEY_OPTIONS } from '@/features/settings/model/settingsOptions'
import type { FollowUpBehavior, SendKeyMode, Settings } from '@/features/settings/model/settings-model'

export interface SettingsGeneralSectionProps {
  settings: Settings
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void
}

export function SettingsGeneralSection({ settings, set }: SettingsGeneralSectionProps) {
  const isMac = /Mac/.test(navigator.platform)
  const [notifyHint, setNotifyHint] = useState('')
  const [testing, setTesting] = useState(false)
  useEffect(() => {
    if (!testing || !settings.notifyOnComplete) return
    const timer = window.setTimeout(() => {
      const sent = notifyCompletion('test:' + Date.now(), '测试通知已送达')
      setNotifyHint(sent ? '已请求系统发送测试通知' : document.hasFocus() ? '窗口仍在前台，未发送通知' : '通知不可用，请检查系统权限')
      setTesting(false)
    }, 3000)
    return () => clearTimeout(timer)
  }, [testing, settings.notifyOnComplete])

  const sendOptions = SEND_KEY_OPTIONS.map((opt) => ({
    value: opt.value,
    label: opt.value === 'mod-enter' && isMac ? '⌘+Enter' : opt.label,
  }))

  const toggleNotify = async (checked: boolean) => {
    if (!checked) {
      setTesting(false)
      set('notifyOnComplete', false)
      setNotifyHint('')
      return
    }
    if (typeof Notification === 'undefined') {
      setNotifyHint('当前环境不支持系统通知')
      return
    }
    if (Notification.permission === 'denied') {
      set('notifyOnComplete', false)
      setNotifyHint('系统通知权限已被拒绝，请在浏览器或系统设置中放行')
      return
    }
    if (Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission()
        if (perm !== 'granted') {
          set('notifyOnComplete', false)
          setNotifyHint('未授予系统通知权限')
          return
        }
      } catch {
        set('notifyOnComplete', false)
        setNotifyHint('无法申请系统通知权限')
        return
      }
    }
    set('notifyOnComplete', true)
    setNotifyHint('')
  }

  return (
    <section className="set-sec">
      <SettingsGroup title="启动与窗口">
        <Row label="启动时打开" hint="上次项目不可用时返回我的创作">
          <Seg ariaLabel="启动时打开" value={settings.startup} options={[
            { value: 'home', label: '首页创作' }, { value: 'projects', label: '我的创作' }, { value: 'last', label: '上次项目' },
          ]} onChange={v => set('startup', v as Settings['startup'])} />
        </Row>
        <CloseBehavior />
      </SettingsGroup>
      <SettingsGroup title="对话与输入">
        <Row
          label="发送快捷键"
          hint={settings.sendKey === 'enter'
            ? '按 Enter 直接发送，Shift+Enter 换行'
            : `按 ${isMac ? '⌘' : 'Ctrl'}+Enter 发送，Enter 换行`}
        >
          <Seg
            ariaLabel="发送快捷键"
            value={settings.sendKey}
            options={sendOptions}
            onChange={(v) => set('sendKey', v as SendKeyMode)}
          />
        </Row>
        <Row
          label="生成中发送消息"
          hint={settings.followUpBehavior === 'steer'
            ? '优先向运行中的 Agent 实时插话，未送达时自动排入队列'
            : '先加入追问队列，当前回合结束后自动续发'}
        >
          <Seg
            ariaLabel="生成中发送消息"
            value={settings.followUpBehavior}
            options={FOLLOW_UP_OPTIONS}
            onChange={(v) => set('followUpBehavior', v as FollowUpBehavior)}
          />
        </Row>
      </SettingsGroup>
      <SettingsGroup title="通知">
        {window.fengmotion?.notify ? <TaskNotifications /> : <>
        <Row
          label="完成提醒"
          hint="仅在窗口失焦时提醒渲染完成、长回合结束（至少 60 秒）和等待审片"
        >
          <Checkbox
            checked={settings.notifyOnComplete}
            onCheckedChange={(v) => { void toggleNotify(v === true) }}
            aria-label="完成提醒"
          />
        </Row>
        {settings.notifyOnComplete && <>
          <Row label="系统提示音" hint="遵循设备的通知和勿扰设置">
            <Checkbox aria-label="系统提示音" checked={settings.notificationSound} onCheckedChange={v => set('notificationSound', v === true)} />
          </Row>
          <Row label="测试通知" hint={testing ? '请在 3 秒内切换到其他窗口' : '点击后切换到其他窗口，3 秒后发送'}>
            <Button variant="outline" size="sm" disabled={testing} onClick={() => { setNotifyHint(''); setTesting(true) }}>测试通知</Button>
          </Row>
        </>}
        {notifyHint && <p role="status" className="set-hint">{notifyHint}</p>}
        </>}
      </SettingsGroup>
    </section>
  )
}
