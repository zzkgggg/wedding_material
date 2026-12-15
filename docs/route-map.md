# 路由映射（Route map）

> 状态：现行 | 核验日期：2026-12-15 | 对应提交：基于 `36458555` 的 STEP 01 变更

## 一句话

产品只有一个素材图库，使用 `/api/eagle`。婚策工作区使用独立的 `/api/wedding`。
`/photos`、`/api/photos` 前缀与空继承控制器已随照片图库删除；门禁规则
`retired-photo-library` 与 `inherited-controllers` 拒绝它们回来（见
[library-sharing-gate](library-sharing-gate.md)）。

以下路由按 `apps/api/src` 的 `@Controller` 与方法装饰器核对（2026-12-12）。API 使用全局前缀
`api`（`apps/api/src/main.ts`）。

## 认证与账号

| 前缀                           | 路由                                                                                                                                                   | 职责                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `auth.controller.ts`（无前缀） | `POST auth/login`、`auth/refresh`、`auth/logout`；`GET auth/me`；`GET/PUT auth/privacy-visibility`；`PATCH auth/me/username`、`PATCH auth/me/password` | 会话、用户名修改、唯一私密可见性偏好、改密 |
| 同上（管理员）                 | `POST admin/users`；`PATCH admin/users/:userId/password`、`admin/users/:userId/disabled`                                                               | 管理员建号（含用户名）与停用               |

## 素材图库（`eagle`）

| 前缀                                      | 主要路由（节选）                                                                                                                                                                                                                      | 职责                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `eagle.controller.ts`                     | `GET assets`、`POST assets/selection`、`POST assets/filter-count`、`GET assets/:assetId`、`PATCH assets/:assetId`、`PATCH assets/batch`、`POST assets/facts`、`GET asset-updates`、`POST asset-updates`                               | 列表、选择、筛选计数、详情与批量修改                                                                                      |
| 同上（回收站）                            | `GET trash`、`GET trash/:assetId`、`POST trash/restore`、`DELETE trash`、`POST trash/empty`、`POST assets/trash`、`POST assets/batch/trash                                                                                            | purge                                                                                                                     | restore`                                                                                                                                                                                                                                                                                 | 删除、恢复、清空与永久删除 |
| 同上（媒体与派生）                        | `GET assets/:assetId/original`、`GET assets/:assetId/content`、`GET assets/:assetId/renditions/:renditionId(/content)`、`GET assets/:assetId/pyramid`、`GET assets/:assetId/pyramids/:pyramidId/tiles/:level/:x/:y`                   | 原文件、预览、分享版内容与金字塔切片                                                                                      |
| 同上（分享图）                            | `POST/GET/DELETE assets/:assetId/share-renders(/...)`                                                                                                                                                                                 | 分享渲染任务；由独立 share-renderer 执行                                                                                  |
| 同上（编辑）                              | `POST assets/batch/edit-render-context`、`POST assets/batch/edit-renders`、`POST assets/:assetId/edit-renders`、`GET assets/:assetId/edit-renders/:jobId`、`GET/PUT assets/:assetId/edit-recipe`、`GET/PUT watermark-presets(/...)`   | 图片编辑成片与水印预设                                                                                                    |
| 同上（标签／智能文件夹）                  | `GET/POST tags                                                                                                                                                                                                                        | manual-tags`、`POST tags/merge`、`PATCH/DELETE tags/:tagId`、`GET/POST tag-groups                                         | manual-tag-groups`、`PATCH/DELETE tag-groups/:groupId`、`PUT assets/:assetId/tags`、`PUT assets/:assetId/manual-tags`、`POST assets/batch/manual-tags`、`GET/POST smart-folders`、`PATCH smart-folders/:folderId`、`POST smart-folders/:folderId/move`、`DELETE smart-folders/:folderId` | 人工标签、分组、智能文件夹 |
| 同上（隐私）                              | `GET/PUT privacy-settings`                                                                                                                                                                                                            | 私密标签设置                                                                                                              |
| 同上（查重）                              | `GET duplicates`、`GET duplicates/:signature/members`、`POST duplicates/scan                                                                                                                                                          | cleanup                                                                                                                   | ignore`                                                                                                                                                                                                                                                                                  | 查重扫描与清理             |
| 同上（操作）                              | `POST operations`、`GET operations`、`GET operations/:operationId/results`、`POST operations/:operationId/undo                                                                                                                        | retry                                                                                                                     | cancel`、`POST assets/:assetId/processing-retry`                                                                                                                                                                                                                                         | 用户批量操作与回执         |
| 同上（能力）                              | `GET media-capabilities`                                                                                                                                                                                                              | 部署能力协商（含 RAW/HEIF 预算）                                                                                          |
| `eagle-upload.controller.ts`              | `POST eagle/uploads`、`POST eagle/uploads/check-content(-batch)`、`POST eagle/uploads/status-batch`、`GET eagle/uploads/:id`、`GET/POST eagle/uploads/:id/parts(/...)`、`POST eagle/uploads/:id/complete`、`DELETE eagle/uploads/:id` | 分片上传（群晖导入与网页共用）                                                                                            |
| `eagle-browser-capture.controller.ts`     | `POST eagle/browser-captures`、`GET/:clientCaptureId`、`POST .../parts/:partNumber`、`GET .../parts`、`POST .../complete`、`DELETE :clientCaptureId`                                                                                  | 浏览器采集                                                                                                                |
| `eagle-vector.controller.ts`              | `GET eagle/vector/summary                                                                                                                                                                                                             | progress                                                                                                                  | review-summary                                                                                                                                                                                                                                                                           | host                       | tags         | suggestions                     | unclassified`、`PATCH tags/:tagId`、`POST tags/:tagId/rebuild`、`GET tags/:tagId/assets`、`POST embeddings/retry-failed | scan-missing`、`POST suggestions/scan-unclassified`、`POST suggestions/:suggestionId/review`、`POST suggestions/review-batch` | 向量搜索与标签建议审核 |
| `eagle-import.controller.ts`              | `GET/POST eagle/imports`、`GET eagle/imports/libraries`、`GET :runId`、`POST :runId/manifest/chunks                                                                                                                                   | preflight                                                                                                                 | cancel`、`GET :runId/items`、`POST :runId/items/:itemId/retry                                                                                                                                                                                                                            | reset-upload               | upload       | finish`、`GET :runId/reconcile` | Eagle 图库迁移导入                                                                                                      |
| `eagle/agent/library-agent.controller.ts` | 见 [library-agent](library-agent.md)：`GET kinds                                                                                                                                                                                      | instructions`、`PUT instructions`、`GET assets`、`GET assets/:id/preview`、`GET/POST requests`、`POST requests/:id/review | cancel`、`GET requests/by-number/:number`、`GET requests/:id(/history)`、`POST requests/:id/items/:itemId/review                                                                                                                                                                         | undo`                      | 整理审批框架 |

## 任务与处理

| 前缀                              | 路由                                                                                                                                                       | 职责                                                                                                          |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `eagle-task-center.controller.ts` | `GET eagle/tasks`、`GET eagle/tasks/history`、`GET eagle/tasks/events`、`PATCH eagle/tasks/policy`、`POST eagle/tasks/retry`、`PATCH eagle/tasks/settings` | 任务中心；`POST eagle/tasks/start` 已随照片图库删除，任务族 `FACES`、`PHOTO_MAP` 不存在，`APPROVALS` 是审批族 |
| `eagle-processing.controller.ts`  | `GET admin/eagle-processing/reader-metrics                                                                                                                 | summary                                                                                                       | jobs | settings`、`POST jobs/:jobId/retry`、`POST retry-failed`、`POST reconcile`、`PATCH settings` | 处理设置与媒体任务管理（管理员） |

## 支撑

| 前缀                           | 路由                             | 职责                                     |
| ------------------------------ | -------------------------------- | ---------------------------------------- |
| `workspace-changes.controller` | `GET library/changes`            | 界面变化发现；只返回 `MATERIAL` 一个范围 |
| `health.controller.ts`         | `GET health`、`GET health/ready` | 存活与就绪                               |
| `csp-report.controller.ts`     | `POST security/csp-report`       | CSP 上报                                 |

## 改路由时注意

- 路由只声明一次；不要用控制器继承复制前缀，`inherited-controllers` 会拒绝。
- 新增端点时检查可见性、owner、私密和版本守卫；写入口必须复用 operations 队列。
- gateway `deploy/gateway/nginx.conf` 不含 `/api/photos`；媒体内容路径走 `/api/eagle/assets/...`。
- `npm run architecture:check` 与 `npm run test:architecture` 覆盖退役路由字符串、能力登记和依赖方向。

## 婚策工作区

网页入口 `/agent`，控制器 `apps/api/src/wedding/wedding.controller.ts`，以下路径基于 `/api/wedding`。契约见 `packages/contracts/openapi.json`。仅浏览器会话，写操作校验来源。访问范围与版本冲突策略见[婚策工作区](wedding-agent.md)。

- 收件使用 `POST sync`、`GET questionnaires`、`GET questionnaires/:id` 和 `GET attachments/:id`。
- 项目使用 `GET/POST projects`、`PUT projects/:id/questionnaires`。项目下的 `inputs`、`outline`、`versions` 支持 GET，`generate`、`restore` 支持 POST。
- 节点使用 `GET nodes/:id/messages`、`PATCH nodes/:id`、`POST nodes/:id/discuss`、`POST suggestions/:id/apply`。任务使用 `GET runs/:id` 和 `POST runs/:id/retry`。
- 管理员维护 `GET/PUT access` 和 `GET/PUT providers`，授权成员可读模型配置。
