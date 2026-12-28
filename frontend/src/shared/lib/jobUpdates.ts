/** 只转发当前窗口已经读到的作业。没有订阅时不保留数据，观察者不能打断提交或轮询。 */
export function jobUpdates<T>() {
  const listeners = new Set<(update: T) => void>()
  return {
    subscribe(listener: (update: T) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish(update: T) {
      for (const listener of listeners) {
        try { listener(update) } catch (error) { console.error('作业状态同步异常', error) }
      }
    },
  }
}
