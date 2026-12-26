/** 只解析后端筛选过的源码文本。项目路径仅作表内键，不加载或执行任何项目模块。 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveNodeModules } from './render-shared.mjs'

const requireFrom = createRequire(path.join(resolveNodeModules(import.meta.dirname), 'bot-inspector.js'))
const { parse } = requireFrom('@babel/parser')
const extensions = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs']

function describe(code) {
  const { body } = parse(code, { sourceType: 'module', plugins: ['jsx', 'typescript'] }).program
  const imports = new Map(), definitions = new Map(), exports = new Map()
  for (const item of body) {
    if (item.type === 'ImportDeclaration' && item.importKind !== 'type') {
      for (const spec of item.specifiers) {
        if (spec.importKind === 'type') continue
        const name = spec.type === 'ImportNamespaceSpecifier' ? '*' : spec.imported?.name ?? 'default'
        imports.set(spec.local.name, { source: item.source.value, name })
      }
    }
    const named = item.type === 'ExportNamedDeclaration'
    if (item.type === 'ExportDefaultDeclaration') exports.set('default', item.declaration)
    if (named && !item.source && item.exportKind !== 'type') {
      for (const spec of item.specifiers) exports.set(spec.exported.name, spec.local)
    }
    const declaration = named ? item.declaration : item
    function define(id, value) {
      if (id?.type !== 'Identifier') return
      definitions.set(id.name, value)
      if (named) exports.set(id.name, value)
    }
    if (declaration?.type === 'FunctionDeclaration') define(declaration.id, declaration)
    if (declaration?.kind === 'const') {
      for (const variable of declaration.declarations) define(variable.id, variable.init)
    }
  }
  return { body, imports, definitions, exports }
}

function imported(module, node, source, name) {
  if (!node || node.computed || (node.type === 'JSXIdentifier' && /^[a-z]/.test(node.name))) return false
  if (node.type === 'MemberExpression' || node.type === 'JSXMemberExpression') {
    const owner = module.imports.get(node.object.name)
    return owner?.source === source && (owner.name === '*' || (source === 'react' && owner.name === 'default'))
      && node.property.name === name
  }
  const symbol = module.imports.get(node.name)
  return symbol?.source === source && symbol.name === name
}

function importedFile(files, from, source) {
  if (!source.startsWith('./') && !source.startsWith('../')) return null
  const base = path.posix.join(path.posix.dirname(from), source)
  if (Object.hasOwn(files, base)) return base
  const matches = extensions.flatMap(ext => [base + ext, base + '/index' + ext])
    .filter(file => Object.hasOwn(files, file))
  return matches.length === 1 ? matches[0] : null
}

// 只沿 registerRoot 的实参和返回树查找。普通画面组件、未使用的 JSX 和条件分支不能作为修复依据。
function collect(module, node, ids) {
  if (node?.type === 'JSXText') return !node.value.trim()
  if (node?.type === 'JSXExpressionContainer') {
    return node.expression.type === 'JSXEmptyExpression' || collect(module, node.expression, ids)
  }
  const tag = node?.openingElement?.name
  if (node?.type === 'JSXFragment' || imported(module, tag, 'remotion', 'Folder')
      || imported(module, tag, 'react', 'Fragment')) {
    return node.children.every(child => collect(module, child, ids))
  }
  if (!imported(module, tag, 'remotion', 'Composition')) return false
  const props = node.openingElement.attributes
  const attrs = props.filter(prop => prop.name?.name === 'id')
  if (attrs.length !== 1 || props.slice(props.indexOf(attrs[0]) + 1).some(prop => prop.type === 'JSXSpreadAttribute')) return false
  const value = attrs[0].value
  const literal = value?.type === 'JSXExpressionContainer' ? value.expression : value
  const id = literal?.type === 'StringLiteral' ? literal.value : null
  if (!id || !/^[a-zA-Z0-9\u4E00-\u9FFF-]+$/.test(id) || ids.has(id)) return false
  ids.add(id)
  return true
}

function compositions(files, entry, module, root) {
  const ref = root?.type === 'Identifier' && module.imports.get(root.name)
  if (ref) {
    const file = importedFile(files, entry, ref.source)
    if (!file) return []
    module = describe(files[file])
    root = module.exports.get(ref.name)
  }
  if (root?.type === 'Identifier') root = module.definitions.get(root.name)
  if (!['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression'].includes(root?.type)
      || root.async || root.generator || root.params.length) return []
  let result = root.body
  if (result.type === 'BlockStatement') {
    if (result.body.length !== 1 || result.body[0].type !== 'ReturnStatement') return []
    result = result.body[0].argument
  }
  const ids = new Set()
  return collect(module, result, ids) ? [...ids] : []
}

function isRegistration(module, node) {
  return node?.type === 'CallExpression' && imported(module, node.callee, 'remotion', 'registerRoot')
}

// 条件注册或同一入口多次注册时，不能只取第一处。未调用的函数声明不参与判断。
function nestedRegistration(module, node) {
  if (!node || typeof node !== 'object' || /Function|Method/.test(node.type)) return false
  if (isRegistration(module, node)) return true
  return Object.values(node).some(child => nestedRegistration(module, child))
}

/** 空数组标记检测到入口但无法确定所有合成。调用方不能据此自动切换到其他入口。 */
export function inspectCompositions(files) {
  const entries = Object.create(null)
  for (const [entry, code] of Object.entries(files)) {
    if (!code.includes('registerRoot') || !code.includes('remotion')) continue
    try {
      const module = describe(code)
      const calls = []
      for (const item of module.body) {
        if (isRegistration(module, item.expression)) calls.push(item.expression)
        else if (nestedRegistration(module, item)) calls.push(null)
      }
      if (!calls.length) continue
      entries[entry] = calls.length === 1 && calls[0]?.arguments.length === 1
        ? compositions(files, entry, module, calls[0].arguments[0]) : []
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      entries[entry] = []
    }
  }
  return entries
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdin.setEncoding('utf8')
  let input = ''
  for await (const chunk of process.stdin) {
    input += chunk
    if (input.length > 52_000_000) throw new Error('source_too_large')
  }
  process.stdout.write(JSON.stringify(inspectCompositions(JSON.parse(input))))
}
