# 检索原文与辅助能力采用

状态：已实现（2026-11-28），由源码和隔离接口测试核验，不以历史视频日志作为证据。

## 接口

GET `/api/retrieval/search?q=...&kinds=technique,capability,skill&limit=8`：原技法/风格/镜头卡/组件及启用导入技能都可检索。主工作流不限制kinds。向量不可用时以真实原文做字面匹配，status=DEGRADED_LITERAL_*，不冒充语义结果。首次无向量服务也保存文字索引；导入/删除/停用技能触发该来源重建。

GET `/api/retrieval/source?kind=capability|skill|technique&id=...&path=可选&offset=0`：返回kind、id、sourceVersion、entryPath、files、path、content、nextOffset、truncated。

- 省略path时直接返回入口正文和文件清单；继续按返回的包内相对路径读依赖。nextOffset非空时继续分页，正文每页最多120000字符。
- skill按包ID/commit定位完整包，停用返回409；capability兼容既有lemo/shotcraft/scene标识，读取范围为所属来源库而非单个组件目录，因此公共源码也可读。
- technique返回完整技法JSON及可确定的源文件；不可映射明确说明，不猜任意磁盘路径。
- 文件清单最多5000，二进制/过大项明确说明；正文最大8MiB，超限413、二进制415、路径越界或符号链接400。新skill不需要新增仓库名分支。

## 制作工具

每轮CreateAgentRunner都在实际工作副本安装`.fengmotion/tools/library.mjs`，本机API地址由LocalApiUrl注入，Codex/Claude/DSH共用。它提供search/read/use；read可将完整文本写入项目内新文件，拒绝不完整分页及覆盖；use须先读来源且实际工程文件存在，记录其hash。

自动候选查询先去掉系统技能说明，短修改结合原需求，防止长技能清单污染查询。主流程绑定不关闭工具入口。精确目标修改也经同一Agent准备链并保留日志。

`retrieval-agent-log.md`保存搜索/读取事实，`reference-usage.md`保存AI声明及文件存在校验，均随ProjectNotes从候选副本写回。`verification=agent-declared-file-present`不等于算法判断确实采用，更不等于质量通过。无关条目可不采用并写原因。

## 运行资源

开发脚本显式指定能力库根，桌面资源包含原能力库说明、组件、共享依赖及许可，桌面启动向后端传该根；不再只带海报与预览源码。知识库本身只读。
