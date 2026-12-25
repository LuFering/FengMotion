/**
 * 工作台草稿的大图（参考帧 / 批注原图）本地持久化：独立的原生 IndexedDB，一稿一行。
 *
 * 为什么不放 localStorage：整张 base64 截图远超其约 5MB 配额，且会挤占文字草稿。
 * 为什么单独一个库：与旧素材库等本地数据隔离，清理草稿截图不波及其他数据。
 *
 * 同页操作走一条 FIFO 队列：按调用顺序依次开启事务，事务完成后才 resolve；
 * 某次失败只 reject 对应调用，队列继续执行后续操作，不会永久阻塞。
 */

const DB_NAME = 'fengmotion-draft-images'
const DB_VERSION = 1
const STORE_NAME = 'drafts'

export interface DraftImageRecord {
  token: string
  images: Record<string, string>
}

interface StoredDraftImageRow extends DraftImageRecord {
  key: string
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    let settled = false
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' })
      }
    }
    request.onsuccess = () => {
      if (settled) {
        // blocked 已按失败返回；迟到的连接直接关掉，避免泄漏。
        request.result.close()
        return
      }
      settled = true
      resolve(request.result)
    }
    request.onerror = () => {
      if (settled) return
      settled = true
      reject(request.error ?? new Error('无法打开草稿截图数据库'))
    }
    request.onblocked = () => {
      if (settled) return
      settled = true
      reject(new Error('草稿截图数据库正被其他页面占用'))
    }
  })
}

function getDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  let reset: () => void = () => {}
  const pending = openDB().then(
    (db) => {
      // 其他页面升级或连接关闭后丢弃缓存，下次操作重新打开，避免之后一直失败。
      db.onversionchange = () => {
        db.close()
        reset()
      }
      db.onclose = () => reset()
      return db
    },
    (error) => {
      reset()
      throw error
    },
  )
  reset = () => {
    if (dbPromise === pending) dbPromise = null
  }
  dbPromise = pending
  return pending
}

let queue: Promise<void> = Promise.resolve()

/** 按调用顺序串行执行；队列尾部吞掉失败，一次失败不会挡住后续操作。 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task)
  queue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/** 开启一次事务并等待它真正完成（commit）后才 resolve。 */
function runRequest<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return getDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let transaction: IDBTransaction
        let req: IDBRequest<T>
        try {
          transaction = db.transaction(STORE_NAME, mode)
          req = request(transaction.objectStore(STORE_NAME))
        } catch (error) {
          reject(error)
          return
        }
        let result: T | undefined
        req.onsuccess = () => {
          result = req.result
        }
        transaction.oncomplete = () => resolve(result as T)
        transaction.onerror = () =>
          reject(transaction.error ?? req.error ?? new Error('草稿截图数据库事务失败'))
        transaction.onabort = () =>
          reject(transaction.error ?? req.error ?? new Error('草稿截图数据库事务中止'))
      }),
  )
}

/** 写入某份草稿的截图记录；同一 key 覆盖旧记录。调用时即快照入参，避免排队期间被改动。 */
export async function writeDraftImages(key: string, record: DraftImageRecord): Promise<void> {
  const snapshot: DraftImageRecord = { token: record.token, images: { ...record.images } }
  await enqueue(() =>
    runRequest('readwrite', (store) =>
      store.put({ key, token: snapshot.token, images: snapshot.images }),
    ),
  )
}

/** 读取某份草稿的截图记录；不存在时返回 null。 */
export async function readDraftImages(key: string): Promise<DraftImageRecord | null> {
  const row = await enqueue(() =>
    runRequest<StoredDraftImageRow | undefined>('readonly', (store) => store.get(key)),
  )
  if (!row) return null
  return {
    token: typeof row.token === 'string' ? row.token : '',
    images: row.images && typeof row.images === 'object' ? row.images : {},
  }
}

/** 删除某份草稿的截图记录；不存在也算成功。 */
export async function deleteDraftImages(key: string): Promise<void> {
  await enqueue(() => runRequest('readwrite', (store) => store.delete(key)))
}

/** 清理图片库本身的键，连同文字草稿已丢失的截图一起删除，不读取图片内容。 */
export async function clearDraftImages(matches?: (key: string) => boolean): Promise<void> {
  if (!matches) {
    await enqueue(() => runRequest('readwrite', (store) => store.clear()))
    return
  }
  await enqueue(() => runRequest('readwrite', (store) => {
    const keys = store.getAllKeys()
    // 查找和删除共用事务，完成后才允许队列中的下一次写入。
    keys.addEventListener('success', () => {
      for (const key of keys.result) {
        if (typeof key === 'string' && matches(key)) store.delete(key)
      }
    })
    return keys
  }))
}
