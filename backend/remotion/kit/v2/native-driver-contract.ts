/** Data-only page contract, shared by the import CLI and the iframe bridge. */
export type NativePageTimeUnit = 'milliseconds' | 'seconds'
export type NativePageDriver = {
  /** Own-property path from window, for example movie.drawFrame. No expressions. */
  handler: string
  timeUnit: NativePageTimeUnit
  /** A function called once (awaiting its result), or an explicitly awaited Promise. */
  readiness?: {path: string; type: 'function' | 'promise'}
}

function record(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error(`${label} 必须是 JSON 对象`)
  if (Object.keys(value).some((key) => !keys.includes(key))) throw new Error(`${label} 包含未知配置字段`)
  return value as Record<string, unknown>
}

export function nativeDriverPath(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length > 256
      || !/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(value)
      || value.split('.').some((part) => ['__proto__', 'prototype', 'constructor'].includes(part))) {
    throw new Error(`${label} 必须是安全的全局属性路径，例如 movie.drawFrame；不允许表达式或原型路径`)
  }
  return value
}

export function validateNativeDriver(value: unknown): NativePageDriver {
  if(value && typeof value==='object' && 'schemaVersion' in value) {
    const spec=record(value,['schemaVersion','seek','ready'],'NativeFilm driver')
    if(spec.schemaVersion!==1)throw new Error('NativeFilm driver.schemaVersion 必须为 1')
    const seek=record(spec.seek,['path','timeUnit'],'NativeFilm driver.seek')
    const ready=spec.ready===undefined?undefined:record(spec.ready,['path','kind'],'NativeFilm driver.ready')
    return validateNativeDriver({handler:seek.path,timeUnit:seek.timeUnit,...(ready?{readiness:{path:ready.path,type:ready.kind}}:{})})
  }
  const input = record(value, ['handler', 'timeUnit', 'readiness'], 'NativeFilm driver')
  const handler = nativeDriverPath(input.handler, 'NativeFilm driver.handler')
  if (input.timeUnit !== 'seconds' && input.timeUnit !== 'milliseconds') throw new Error('NativeFilm driver.timeUnit 必须显式为 seconds 或 milliseconds')
  const driver: NativePageDriver = {handler, timeUnit: input.timeUnit}
  if (input.readiness !== undefined) {
    const ready = record(input.readiness, ['path', 'type'], 'NativeFilm driver.readiness')
    if (ready.type !== 'promise' && ready.type !== 'function') throw new Error('NativeFilm driver.readiness.type 必须为 function 或 promise')
    driver.readiness = {path: nativeDriverPath(ready.path, 'NativeFilm driver.readiness.path'), type: ready.type}
  }
  return driver
}

export function resolveNativeDriver({driver, handler, timeUnit}: {
  driver?: NativePageDriver; handler?: 'renderAt' | 'seek'; timeUnit?: NativePageTimeUnit
}): NativePageDriver {
  if (driver !== undefined) {
    if (handler !== undefined || timeUnit !== undefined) throw new Error('NativeFilm driver 不能与旧 handler/timeUnit 配置混用')
    return validateNativeDriver(driver)
  }
  if (handler !== undefined && handler !== 'renderAt' && handler !== 'seek') throw new Error(`NativeFilm handler 不支持：${String(handler)}`)
  if (timeUnit !== undefined && timeUnit !== 'milliseconds' && timeUnit !== 'seconds') throw new Error(`NativeFilm timeUnit 不支持：${String(timeUnit)}`)
  return {handler: handler ?? 'renderAt', timeUnit: timeUnit ?? 'milliseconds'}
}
