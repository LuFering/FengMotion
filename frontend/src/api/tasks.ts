/**
 * 任务域（README §3.3 / task.md）：创建、列表、详情、取消与事件流。
 *
 * 这个域最容易犯的错是「把没发生的事说成已发生」，所以三处刻意收紧了：
 * 1. **发送前校验**：创建任务必须先过 `validate.assertTaskRequestSendable` ——
 *    02 §1 把「目标身份/版本/时间/区域/硬约束无法完整编码」列为 P0 阻塞，
 *    现有后端会忽略未知字段，本地 `preview` 引用可能只剩 kind 与 label，发出去就是改错对象；
 * 2. **取消只是受理**：202 不等于已取消，终态以事件流/快照为准（task.md §6.3、02 §5）；
 * 3. **变更集的 404 与「无变更」是两件事**（02 §1 兼容表里旧后端把两者混在一起了）。
 */
import type {
  AgentTask,
  Page,
  TaskAcceptedResponse,
  TaskListQuery,
  TaskRequest,
} from '@/api/contracts'
import type { HttpClient } from './http'
import { assertTaskRequestSendable } from './validate'
import { asPage } from './pagination'
import { openTaskEventStream } from './streams'
import type { TaskEventStreamHandle, TaskEventStreamHandlers, TaskEventStreamOptions } from './streams'

export interface CreateTaskOptions {
  /** 同一次用户意图的重试必须复用同一个键（README §2.7：24h 内同 key 同 body 重放首次结果）。 */
  idempotencyKey?: string
  /** 创建时的项目版本；版本已变服务端返回 412，要求用户确认后重新发起（02 §4、task.md §6.4）。 */
  ifMatch?: string
  signal?: AbortSignal
  /** 预览媒体的真实时长（秒），用于核对引用时间是否越界；不知道就不传，校验不会因此假装通过。 */
  previewDurationSeconds?: number
  /** 服务端已知的场景 ID 集合；给了就核对引用指向的场景是否真实存在。 */
  knownSceneIds?: string[]
  /** 服务端已知的产物 ID 集合；给了就核对 artifact 引用。 */
  knownArtifactIds?: string[]
}

export interface TasksResource {
  create(projectId: string, request: TaskRequest, options?: CreateTaskOptions): Promise<TaskAcceptedResponse>
  list(projectId: string, query?: TaskListQuery): Promise<Page<AgentTask>>
  get(taskId: string): Promise<AgentTask>
  cancel(taskId: string): Promise<void>
  stream(
    taskId: string,
    handlers?: TaskEventStreamHandlers,
    options?: TaskEventStreamOptions,
  ): TaskEventStreamHandle
}

export function createTasksResource(http: HttpClient): TasksResource {
  return {
    async create(projectId, request, options = {}) {
      // 校验放在发请求之前，且用的是**当前配置**里的开关：本地未冻结扩展字段默认禁用（02 §4）。
      // 这里不做「有问题就发出去等回执」的折中 —— 服务端忽略未知字段时不会报错，只会改错东西。
      assertTaskRequestSendable(
        request,
        { allowLocalModifyExtensions: http.config.allowLocalModifyExtensions },
        {
          routeProjectId: projectId,
          previewDurationSeconds: options.previewDurationSeconds,
          knownSceneIds: options.knownSceneIds,
          knownArtifactIds: options.knownArtifactIds,
        },
      )
      // 202 + TaskAcceptedResponse 只表示任务已入队（README §2.3）；
      // 进度与终态一律从 `/tasks/{id}/events` 订阅，或读 task 快照。
      return http.post<TaskAcceptedResponse>(`/projects/${projectId}/tasks`, request, {
        idempotencyKey: options.idempotencyKey,
        ifMatch: options.ifMatch,
        signal: options.signal,
      })
    },

    async list(projectId, query) {
      // 排序默认 created_desc，由服务端实现（README §2.5：不在前端重排后再显示，那样和分页对不上）。
      // 形状统一交给共享 pagination.asPage：裸数组包成 Page，认不出的形状抛错而不是原样透传。
      const payload = await http.get<unknown>(`/projects/${projectId}/tasks`, {
        query: query ? { ...query } : undefined,
      })
      return asPage<AgentTask>(payload, { source: `GET /projects/${projectId}/tasks` })
    },

    get(taskId) {
      // 任务快照是终态判断的另一半依据（另一半是终态事件）；`progress` 缺失表示后端给不出可信进度，
      // 不要在这里补 0 或伪造百分比。
      return http.get<AgentTask>(`/tasks/${taskId}`)
    },

    async cancel(taskId) {
      // 202 只是「受理」：后端尽力停止，最终是否真的取消以 `cancelled` 事件或快照状态为准
      // （task.md §6.3、02 §5：取消与完成的竞态中只有一个终态，可能最终是 completed）。
      // 所以本方法返回 void —— 绝不在这里对外宣称「已取消成功」。
      // 终态任务再取消，服务端返回 409 cancelled，如实抛出交给界面说明。
      // 不带 Idempotency-Key：README §2.7 只要求创建型 POST 幂等，取消重发没有创建语义。
      await http.post<void>(`/tasks/${taskId}/cancel`, undefined, { idempotencyKey: null })
    },

    stream(taskId, handlers, options) {
      // 直接转发给 streams.openTaskEventStream：断线重连、seq 去重、缺口补齐、终态唯一都在那里。
      // 这一层不重复实现，也不加「连不上就当完成」的兜底（README §2.9：断线不得当作完成）。
      return openTaskEventStream(http, taskId, handlers ?? {}, options ?? {})
    },
  }
}
