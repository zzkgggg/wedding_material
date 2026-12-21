# 上传协议（网页批量导入）

状态：现行规格（发布状态以 `current-runtime.md` 为准）
核验日期：2026-12-21
对应提交：基于 `49258b16` 的素材库拖放与粘贴变更

上传协议只有 `/api/eagle/uploads` 一组路由，使用端只有网页；群晖导入工具（`scripts/synology-import`）与 Eagle 迁移工具（`plugins/eagle-importer`）复用同一路由，但不使用本协议的并发/内存预算。

本文件是上传算法的唯一规格来源。网页批量导入按以下流程、以下并发规则执行。

## 范围

- 网页批量导入：`apps/web/src/lib/library-upload-queue.ts`、`upload-dedupe.ts`、`eagle-api.ts`。
- Eagle 迁移工具与群晖导入工具采用同一会话分片大小规则，但不使用本协议的并发/内存预算。
- 服务端在 `UploadSession.partSize` 持久化协商结果；恢复路径原样返回，不由客户端或导入器重算。

## 网页导入入口

选择文件、拖放和粘贴统一调用 `importFiles(File[])`。拖放和粘贴只在普通素材列表接收，预览、编辑器或对话框打开时暂停。外部文件拖入卡片、侧栏或空白处均可上传，内部排序手势保持原行为。粘贴只读取用户触发的粘贴事件中浏览器提供的图片文件，不抓取网址，也不抢占输入框。没有有效文件名或使用浏览器占位名 `image.png` 的图片按本地时间和序号命名，保留剪贴板提供的字节。

每次导入向现有队列提交一批，完成后按查询键刷新，保留当前筛选。单击选图后按 `T` 打开添加标签框，支持多选。导入本身不改变选中项。

隔离环境实测，粘贴一张 1020 × 610 的截图触发一次查重、一个会话、一次签名、一次分片 PUT、一次完成请求及一次状态查询。再次粘贴相同内容只触发查重，未再传输文件。一次拖入 DNG、HEIC 与 56.4 MiB 的 MP4 共触发两次批量查重、三组会话／签名／完成请求、六次分片 PUT、三次批量状态查询和一次列表刷新。轮询与查重次数随文件和耗时变化。相比选择相同文件，新增入口预计额外 SQL、事务、S3 请求和列表刷新均为零，未测数据库语句总数。

## 流程与状态机

1. **本地指纹**：浏览器 ≤8MiB 用 WebCrypto 一次计算，更大的文件按 4MiB 分块流式。查重仅为优化，指纹失败时放行上传，服务端发布事务仍是权威去重。
2. **批量查重**：`POST /api/eagle/uploads/check-content-batch`，请求 `{items:[{contentSha256,size}]}`，返回 `{exists, privateMatches}`。未解锁私密的会话只查公开内容，不返回私密命中；解锁会话才覆盖私密并可能返回 `privateMatches=true`（提示“已存在（私密）”）。发布事务沿用发起上传时的私密授权快照做同一作用域的权威去重：未解锁会话不会与私密素材去重，会创建独立的公开副本，既不会泄露私密存在性，也不会让用户整包上传后被静默丢弃。客户端按最多 50 个或 80ms 合并（`UploadDedupeChecker`）；调用失败按“不存在”放行。
3. **创建会话**：`POST /api/eagle/uploads`，带 `originalName`、`mimeType`、`size`、`contentSha256`、`duplicatePolicy:"SKIP"`，返回 `{id, partSize}`。分片大小由服务端决定：≤16MiB 的文件单分片；更大的文件每片 16MiB；下限 5MiB。
4. **一次性签名**：`POST /api/eagle/uploads/:id/parts`，请求 `{partNumbers:[...]}`，返回 `{parts:[{partNumber,uploadUrl}]}`。一个文件一次请求；签名过期（HTTP 403）时只对失败分片调用 `POST /api/eagle/uploads/:id/parts/:partNumber` 补签一次。
5. **上传分片**：单文件最多 3 个分片在途；全部最多 4 个文件在途。分片 PUT 直接发往签名地址，不经过 API 凭据。
6. **完成**：`POST /api/eagle/uploads/:id/complete`，请求 `{parts:[{partNumber,etag}]}`。服务端返回 202 时对象已合并、入库任务已入队；客户端**立即释放上传位**，开始下一个文件，不逐文件轮询。
7. **入库确认**：`POST /api/eagle/uploads/status-batch`，请求 `{uploadSessionIds:[...]}`，每 1.5 秒一次，分块 ≤500。
   - `COMPLETED` 且 `eagleAssetId` 非空 → 成功；重复内容按服务端回执标记“重复跳过”。
   - `ABORTED`，或 `FAILED` 且 `finalizationAttempts >= 10` 或 `objectCleanupPending` → 终态失败。
   - 传输错误下一轮自动重试；10 分钟仍未终态：标记为“服务器仍在确认入库”的失败项。
8. **界面**：传输完成显示“已上传，入库校验中”；入库完成后变为“导入成功/已完成”；失败项进入现有重试入口。

## 并发与资源

| 规则           | 值          | 依据                                         |
| -------------- | ----------- | -------------------------------------------- |
| 同时上传文件   | 4           | `UPLOAD_FILE_CONCURRENCY`                    |
| 单文件在途分片 | 3           | `UPLOAD_PART_CONCURRENCY`                    |
| 浏览器指纹并发 | 4           | 与上传位对齐，避免查重拖慢可见并发           |
| 指纹内存上限   | 4 × 8MiB    | 小文件整文件一次哈希，大文件按 4MiB 分块流式 |
| 入库状态轮询   | 1.5 秒 / 次 | 全部终态后停止                               |

## 暂停、取消与续传

- 用户暂停只在文件/分片边界生效：在文件之间暂停，正在传的分片先完成。
- 断点保存在服务端会话上：恢复时读取 `GET .../:id` 与 `GET .../:id/parts`，分片大小以会话持久化的 `partSize` 为准。`INITIATED` 只补缺失分片；`ASSEMBLED`/`FINALIZING` 或本地已记录上传完成 → 进入入库轮询；`COMPLETED` → 直接确认；`ABORTED`/终态 `FAILED` → 清空会话后重新上传。
- 恢复前服务端校验已存在分片的真实大小；与 `partSize` 不一致时返回 409，客户端必须重新开始该文件，不能继续拼接。

## 网页实现映射

| 环节       | 网页实现                         |
| ---------- | -------------------------------- |
| 文件来源   | 用户选择/拖放/粘贴               |
| 指纹       | `sha256File`                     |
| 查重合并   | `UploadDedupeChecker`            |
| 文件调度   | `LibraryUploadQueue`（4 worker） |
| 单文件流程 | `uploadEagleAsset`               |
| 入库轮询   | 队列内 `#pollPending`            |
| 暂停       | 文件之间                         |

## 测试与验证

- 网页入口：`library-clipboard.test.ts`、`useEagleAssetTransferActions.test.tsx` 和 `SekerEaglePage.test.tsx` 覆盖文件解析、视图隔离、拖入取消、输入焦点与快捷键。
- 网页：`library-upload-queue.test.ts`（4 并发、入库不占上传位、暂停/重试）、`upload-dedupe.test.ts`（4 路哈希）、`upload-dedupe-sha256.test.ts`（8MiB 边界与分块）、`eagle-api.test.ts`（批量签名、分片并发、状态批量）。
- 服务端：`UploadSession.partSize` 为可空新增列，恢复与分片列表返回该值；旧会话为空时按文件大小回退到同一 `chooseUploadPartSize` 规则。发布前按迁移和镜像门禁验证。
