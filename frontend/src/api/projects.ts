/**
 * 项目与内容域（README §3.2 / project.md）：项目、时间轴、场景、分镜、镜头参数、产物、版本。
 *
 * 为什么这些端点合成一个 resource：它们全部以 `projectId` 为路径前缀，而且共享同一条并发规则 ——
 * 可变资源（项目、镜头参数、产物）必须用 `If-Match` 条件更新（README §2.7）。
 * 集中一处才能保证「读到的 etag 一定被原样传回去」；散在调用点里迟早会漏。
 *
 * 路径一律相对 base（如 `/projects/prj_1`），base 由 `HttpClient.config` 提供：
 * 02 §1 决定前缀延续 `/api`，且明确「绝不悄悄引入 `/api/v1`」，所以本文件不出现任何前缀。
 */
import type {
  ArtifactType,
  Page,
  PageQuery,
  ProjectCreateRequest,
  ProjectDetail,
  ProjectListQuery,
  ProjectSummary,
  ProjectTracks,
  ProjectUpdateRequest,
  Timeline,
  WorkbenchArtifact,
} from '@/api/contracts'
import type { HttpClient } from './http'
import { asPage } from './pagination'

export interface CreateProjectOptions {
  /** 同一次「新建」的重试必须复用同一个键；缺省时由 HttpClient 生成一次性键（README §2.7）。 */
  idempotencyKey?: string
  signal?: AbortSignal
}

export interface UpdateProjectOptions {
  signal?: AbortSignal
}

export interface ArtifactListQuery extends PageQuery {
  type?: ArtifactType
}

export interface ProjectsResource {
  list(query?: ProjectListQuery): Promise<Page<ProjectSummary>>
  create(body: ProjectCreateRequest, options?: CreateProjectOptions): Promise<ProjectDetail>
  get(projectId: string): Promise<ProjectDetail>
  update(
    projectId: string,
    body: ProjectUpdateRequest,
    etag: string,
    options?: UpdateProjectOptions,
  ): Promise<ProjectDetail>
  /** 归档项目：移出列表，目录与数据保留。 */
  remove(projectId: string): Promise<void>
  /** 物理删除：删掉项目目录与从属数据，不可撤销。 */
  purge(projectId: string): Promise<void>
  timeline(projectId: string): Promise<Timeline>
  /** 项目当前轨道（project.md §4.2）：随编辑变化，与某一版成片清单互不替代。 */
  tracks(projectId: string): Promise<ProjectTracks>
  artifacts(projectId: string, query?: ArtifactListQuery): Promise<Page<WorkbenchArtifact>>
}

export function createProjectsResource(http: HttpClient): ProjectsResource {
  const projectPath = (projectId: string) => `/projects/${projectId}`

  return {
    async list(query) {
      // 筛选参数由服务端解释：project.md §3.1 明确 `q` 只匹配项目名与 tagline，不搜内容；
      // 未知参数按 README §2.5 由服务端忽略，前端不自行过滤后再发（那会骗过 total）。
      const payload = await http.get<unknown>('/projects', { query: query ? { ...query } : undefined })
      return asPage<ProjectSummary>(payload, { source: 'GET /projects' })
    },

    create(body, options = {}) {
      // POST /projects + Idempotency-Key（project.md §3.2）：重试必须复用同一个键，
      // 否则同目录重名会撞 409，或真的建出两个项目。缺省时 HttpClient 生成一次性键（防不住重复点击）。
      return http.post<ProjectDetail>('/projects', body, {
        idempotencyKey: options.idempotencyKey,
        signal: options.signal,
      })
    },

    get(projectId) {
      return http.get<ProjectDetail>(projectPath(projectId))
    },

    update(projectId, body, etag, options = {}) {
      // etag 在签名上必填而不是可选：project.md §3.4 写明「If-Match 缺失返回 412（不是 428）」。
      // 既然缺版本一定被拒，就要求调用方先读一次详情拿到 etag，把失败提前到编译期而不是运行期。
      return http.patch<ProjectDetail>(projectPath(projectId), body, {
        ifMatch: etag,
        signal: options.signal,
      })
    },

    async remove(projectId) {
      // 成功 204（无内容）。有未完成任务时服务端返回 409 conflict 并列出 blockingTasks（project.md §3.5），
      // 这里不吞、不重试：界面要提示「先停掉这些任务」，而不是显示删除成功。
      await http.del(projectPath(projectId))
    },

    async purge(projectId) {
      // purge=true 走物理删除：项目目录与从属数据真的被删掉。
      // 与 remove（归档）分开：归档可恢复，删除不可撤销，界面上必须是两个不同的操作。
      await http.del(projectPath(projectId), { query: { purge: 'true' } })
    },

    timeline(projectId) {
      // Timeline.source 区分 assembly（真实组装）与 demo（演示数据）：演示时间轴不得驱动渲染（project.md §4.1），
      // 本层只如实透出，不在这里降级或加默认值。
      return http.get<Timeline>(`${projectPath(projectId)}/timeline`)
    },

    tracks(projectId) {
      return http.get<ProjectTracks>(`${projectPath(projectId)}/tracks`)
    },

    async artifacts(projectId, query) {
      const payload = await http.get<unknown>(`${projectPath(projectId)}/artifacts`, {
        query: query ? { ...query } : undefined,
      })
      // 只返回真实存在的产物（02 §3：不返回占位）；`type` 由服务端筛选，排序固定 updatedAt 倒序。
      return asPage<WorkbenchArtifact>(payload, { source: `GET /projects/${projectId}/artifacts` })
    },

  }
}
