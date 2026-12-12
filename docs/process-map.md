# 进程与执行宿主（Process map）

> 状态：现行 | 核验日期：2026-12-12 | 对应提交：`refactor/material-only-library`（删除照片模块的改造，尚未推送）
>
> 2026-11-30：Mac/Windows 计算节点已退出；现网唯一 worker 为 2080 `nas-media`，向量由 2080 CUDA 宿主提供；表中 Mac launchd 运行路径为历史。
>
> 本文说明“代码里的进程是什么、谁启动、谁更新”。**现网实际镜像、容器和 release 以
> [current-runtime](current-runtime.md) 为准**；本文不复制动态部署状态。

| 进程            | 代码入口                                               | 常见运行位置                                                         | 启动 / 更新                                                                                                                                                                             | 负责                                                                                   | 不负责                                                         |
| --------------- | ------------------------------------------------------ | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| API             | `apps/api/src/main.ts`                                 | Compose `api`                                                        | 构建 API 镜像；本地 `npm run start:dev --workspace @sekereagle/api`                                                                                                                     | 认证、owner 隔离、查询、上传受理、任务查询、agent 申请读取与提交                       | 不领取媒体任务、不跑后台轮询、不解码整份原图                   |
| operations      | `apps/api/src/asset-operation-executor.ts`             | Compose `operations`，与 API 同一镜像、独立进程                      | `npm run start:operations --workspace @sekereagle/api`                                                                                                                                  | 用户批量操作、上传终结、恢复、维护、查重、整理审批的审批执行（`LIBRARY_AGENT_*` 命令） | 不提供 HTTP；不执行媒体渲染                                    |
| share-renderer  | `apps/api/src/library-share-renderer.ts`               | Compose `share-renderer`，与 API 同一镜像、独立进程（NAS）           | 同一 API 镜像，命令 `node apps/api/dist/library-share-renderer.js`                                                                                                                      | 领取 `LibraryShareRender` 分享图任务；解码/编码并发布永久 `SHARE_JPEG` 衍生图          | 不提供 HTTP；不处理图库媒体任务；不领取 business worker 的任务 |
| library-reader  | `apps/api/src/library-reader.ts`                       | Compose `library-reader`（2080 routeA）                              | 同一 API 镜像，命令 `node apps/api/dist/library-reader.js`；内部端口 3001                                                                                                               | 可重建的内存读取投影；智能文件夹、语义与颜色等筛选分页                                 | 不拥有业务写入、不跑模型                                       |
| business worker | `apps/worker/src/main.ts`                              | 已退出（Mac launchd 历史）；现网批量操作由 Compose `operations` 承担 | 历史路径；不再部署 Mac release                                                                                                                                                          | 历史：媒体任务；现网由 nas-media 领取                                                  | 不改写已提交的业务事实；不提供 HTTP                            |
| nas-media       | `apps/worker/src/main.ts`（同一 worker，受限任务类型） | Compose `nas-media`，2080 NAS                                        | `sekereagle/worker:main-176b06e5-cuda` + `compose.media-capabilities.yml`；任务清单含缩略图、预览、成片、金字塔、颜色、探测、清除、编辑成片、视频、向量；`EAGLE_DEDICATED_MEDIA_NODE=1` | 领取缩略图/预览/成片/探测/颜色/金字塔/视频/向量/编辑成片/清理；心跳声明这些能力        | 不处理 AI 标签与人脸；不提供 HTTP                              |
| CUDA 向量宿主   | `services/cuda-embedding/sekereagle_cuda`              | 2080 NAS 宿主机 venv，`192.168.31.175:11438`                         | 用户 crontab `@reboot` + 5 分钟 watchdog；模型/venv/token 见 current-runtime                                                                                                            | API 文字搜索与 worker `GENERATE_EMBEDDING` 的图片/文字向量                             | 不持有数据库/S3 凭据、不领取业务队列、不解码库内原图           |
| 计算协调器      | `apps/compute-coordinator/main.mjs`、`control.mjs`     | 当前未运行（2080 无协调器；历史）                                    | `npm run start --workspace @sekereagle/compute-coordinator`；日常 `node apps/compute-coordinator/control.mjs status`                                                                    | 节点登记、策略、任务分配                                                               | 不保存图库事实、不拥有业务表                                   |
| 远程媒体节点    | `apps/worker/src/compute-*`                            | 当前无远程节点（Mac/Windows 已退出；历史）                           | 按计算协调器策略领取；能力与版本由节点登记                                                                                                                                              | 有界媒体计算                                                                           | 不直接写业务终态；结果仍走发布协议                             |
| gateway / web   | `deploy/mac/docker-compose.yml`、`apps/web`            | Compose `gateway`、`web`                                             | 2080 `compose.routeA.yml` + `compose.media-capabilities.yml`                                                                                                                            | TLS 同源入口、静态网页                                                                 | 不承载业务规则                                                 |

## 退役能力在代码中的形态

- **人脸**：`services/photo-face` 已删除；worker 拒绝在 `EAGLE_PROCESSING_JOB_KINDS` 里出现
  `ANALYZE_PHOTO_FACES`（启动即失败，部署前先移除该值），历史人脸任务行永远不会被领取。
  计算协调器的 `OPERATIONS` 只剩 `embedding/image/pyramid/video`；旧的 `faces` 是
  `RETIRED_OPERATIONS`：读到仍登记 `faces` 的历史 fleet 状态时会丢弃该值继续加载，
  只登记 `faces` 的节点保持注册但禁用。
- **跨模式发送**：`EagleLibraryTransferService` 与 `SEND` 操作类型已删除；「发送到」与
  `EAGLE_OPERATION_SEND_CONCURRENCY` 不存在。遗留发送计划由退役清理工具处理。
- **照片 agent**：`apps/api/src/photos` 与照片 agent MCP 已退役；现存的整理审批框架见
  [library-agent](library-agent.md)。
- **照片图库的遗留行**：`LibraryMode` 枚举保留 `PHOTO` 值只为读取既有行和清理。worker 对这种
  已退役的模式只领取 `PURGE_ASSET`，并照常处理它的对象删除回执——退役清理工具的 `--wait`
  靠的就是这个；其余媒体任务（发现与唤醒查询）、标签构建和智能文件夹构建都不再选取它
  （`taskPolicySnapshotSql` 的 `purgeOnly`、`libraryIsRunningSql`）。operations 的领取和上传
  恢复只查询素材模式。

## 四条最容易混的边界

1. **Mac 业务执行器已退出**。现网只有 2080 `nas-media` 一个媒体 worker，批量操作由 `operations` 承担；Mac launchd 的 `.runtime/business-worker/releases/...` 仅是历史路径。
2. **operations ≠ library-reader**。operations 执行用户操作、上传终结、恢复和维护；
   library-reader 只提供可重建的读取投影。两者都不在 API 进程里，也都不互相替代。
3. **share-renderer ≠ nas-media**。share-renderer 只领取 `LibraryShareRender` 的交互式分享图任务，
   并发固定为 1；nas-media 领取图库媒体任务。两者不互相领取，也不共享任务种类。
4. **operations ≠ nas-media**。operations 执行用户批量操作、上传终结、恢复和维护；nas-media 是
   唯一媒体 worker，领取其 `EAGLE_PROCESSING_JOB_KINDS` 白名单（含视频与向量）。

## 后台归属规则

- API 只受理、认证、持久化意图和读取状态；耗时写入、扫描和渲染必须进独立进程／队列。
  整理审批的批准／撤销／取消虽然是 HTTP 入口，实际执行在 operations 的 `LIBRARY_AGENT_*` 命令。
- 分享图是交互式临时工作：API 创建/读取 `LibraryShareRender` 队列，`share-renderer` 领取并渲染；
  结果发布为 `EagleAssetRendition(SHARE_JPEG)`，随后按素材生命周期删除。API 和 business worker
  都不领取分享图任务，也不解码分享图原图。
- operations 的领域服务在 API 模块中保持惰性；构造或模块生命周期不得自行启动业务定时器。
- worker 的任务种类、家族、车道和处理器版本从 `library-core` 的
  `MEDIA_TASK_DESCRIPTORS` / `MEDIA_FAMILY_RULES` 同一规则包导出；新增种类必须登记，
  不能只改 `handlers/registry.ts`。
- operations 的查询/受理已拆到 `library-operation-query.service.ts` 与
  `library-operation-admission.service.ts`，执行核心仍在 `eagle-asset-operations.service.ts`。
- 任何“后台”改动先回答：在哪个进程、谁领取、失败后如何恢复、是否会拉低前台 p95。

## 更新顺序

1. 确认目标进程和现用 release／镜像（current-runtime）。
2. 运行安全目标检查和备份；迁移先于应用切换，失败不自动降级数据库。
3. 只替换实际变化的服务；网页更新不需要重启数据库、MinIO 或独立封面容器。
4. 验收健康、真实页面、任务检查点和错误原因，再更新 current-runtime 的核验日期与证据。
