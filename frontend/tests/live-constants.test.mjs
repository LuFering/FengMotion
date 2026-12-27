import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { inspect, applyEdit } from '../live-preview/source-edit.mjs'

const parser = createRequire(import.meta.url)('@babel/parser')
const at = code => {
  const [before] = code.split('<div')
  return { line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') }
}
const read = code => inspect(parser, code, at(code).line, at(code).column)
const edit = (code, path, expect, value) => applyEdit(parser, code, { ...at(code), path, expect, value })

test('同文件常量、嵌套样式和纯文字子项按绑定读取，改动只覆盖当前调用处', () => {
  const setup = `const palette = {ink:'#123456'} as const
const title = 'Original'
const styles = {title: {color: palette.ink, fontSize: 42}} satisfies Record<string, unknown>
`
  const source = setup + 'const Main = () => <div style={styles.title} title={title}>{title}</div>'
  const info = read(source)
  assert.equal(info.attrs.style.props.color.value, '#123456')
  assert.equal(info.attrs.style.props.fontSize.value, 42)
  assert.equal(info.attrs.title.value, 'Original')
  assert.equal(info.children.value, 'Original')
  assert.throws(() => edit(source, ['style', 'fontSize'], 41, 50), { code: 'source_changed' })
  let result = edit(source, ['style', 'fontSize'], 42, 50)
  assert.match(result, /style=\{\{ \.\.\.styles\.title, fontSize: 50 \}\}/)
  result = edit(result, ['style', 'color'], '#123456', '#777')
  result = edit(result, ['style', 'fontSize'], 50, 54)
  result = edit(result, ['#children'], 'Original', 'New')
  result = edit(result, ['title'], 'Original', 'Other')
  assert.ok(result.startsWith(setup))
  assert.equal(read(result).attrs.style.props.color.value, '#777')
  assert.equal(read(result).attrs.style.props.fontSize.value, 54)
  assert.equal(read(result).attrs.title.value, 'Other')
  assert.equal(read(result).children.value, 'New')
})

test('同名参数、对象修改、动态键、函数和模板计算保持只读', () => {
  for (const code of [
    'const size = 12; const A = (size) => <div title={size}/>',
    'const c = {x:3}; c.x++; const A = <div title={c.x}/>',
    'const c = {x:3}; mutate(c); const A = <div title={c.x}/>',
    'const c = {x:3}; const A = <div title={c[field]}/>',
    'const c = {get x(){return 3}}; const A = <div title={c.x}/>',
    'const c = {x:3, ...other}; const A = <div title={c.x}/>',
    'const size = compute(); const A = <div title={size}/>',
    'const size = 3; const A = <div title={`size: ${size}`}/>',
    "import {size} from './external'; const A = <div title={size}/>",
    'const A = () => { const size = 3; return <div title={size}/> }',
  ]) {
    assert.equal(read(code).attrs.title.kind, 'expr', code)
    assert.throws(() => edit(code, ['title'], 3, 4), { code: 'not_static' })
  }
})

test('内联常量缩写写回为完整键值，不能借新增属性注入表达式', () => {
  const code = 'const fontSize = 32; const A = <div style={{fontSize}}/>'
  const result = edit(code, ['style', 'fontSize'], 32, 36)
  assert.equal(read(result).attrs.style.props.fontSize.value, 36)
  assert.throws(() => edit(code, ['style', 'x: foo(), y'], null, 0), { code: 'not_static' })
})
