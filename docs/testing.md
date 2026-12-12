# 测试覆盖与执行

> 状态：现行 | 核验日期：2026-12-12 | 对应提交：`refactor/material-only-library`（删除照片模块的改造，尚未推送）

本文说明当前测试能证明什么、何时运行，以及仍需独立验证的边界。阶段验收记录中的测试数量是历史快照，不作为当前覆盖率或发布承诺。

## 执行入口

在仓库根目录使用 Node.js 22 和 npm workspaces：

```sh
npm ci
npm run db:generate
npm run ci:check
npm run test:worker-leases
npm run contracts:check
npm run test:library-integration
npm run test:cleanup-tool
SEKEREAGLE_TEST_STORAGE_POLICY=1 node --test scripts/testing/storage-policy.test.mjs
PHOTO_WORKBENCH_BASIC=1 npm run test:photo-smoke
```

`ci:check` 包含共用架构门禁、lint、类型、各工作区单测、构建、格式和开源检查。它不等于运行下面所有真实依赖、模型和性能测试。GitHub CI 另运行租约覆盖率门禁、契约漂移、独立 PostgreSQL 与 MinIO、基础 HTTP 素材链路（`test:photo-smoke`）、相机格式 smoke、照片退役清理工具（`test:cleanup-tool`）及镜像构建；MLX 使用单独宿主工作流，人脸运行时的构建步骤已删除。

| 入口                                                                                   | 主要证据                                                                                                           | 依赖及边界                                                                        |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `npm run ci:check`                                                                     | 共享页面／服务契约、模式边界、领域规则、前端交互、请求竞态、资源预算、常规构建                                     | 大部分是单元／组件测试；不能据此宣称真实模型或整机部署已验收                      |
| `npm run test:worker-leases`                                                           | 领取竞争、过期回收、耗尽终态及失效租约拒绝发布；租约模块行／分支／函数覆盖率最低 80%                               | 只度量该模块，不代表全仓库覆盖率；模拟事务与下一行真实数据库测试互补              |
| `npm run contracts:check`                                                              | OpenAPI 生成物与提交内容一致                                                                                       | 重新生成后检查 Git 差异；新增 DTO 时先 `contracts:generate`、审查提交，再检查漂移 |
| `npm run test:library-integration`                                                     | 所有迁移重放（含照片退役迁移）、历史升级、owner FK、事务回滚、删除 outbox、原图失效、登录退出、真实 SQL 分页与恢复 | Docker；新建随机名 PostgreSQL，guard 后运行，结束清理；不使用现用数据库           |
| `npm run test:cleanup-tool`                                                            | 照片退役迁移（空库删表、非空库保留）与清理工具的干跑／应用／续做语义                                               | Node 内置测试；不连接真实数据库                                                   |
| `SEKEREAGLE_TEST_STORAGE_POLICY=1 node --test scripts/testing/storage-policy.test.mjs` | 私有 bucket、应用读写、跨 bucket 与管理权限拒绝                                                                    | Docker；独立 MinIO 和网络，只挂载公开 init／policy 文件；不读取现用凭据           |
| `npm run test:photo-smoke`                                                             | 真实 HTTP 认证、上传、worker 处理、元数据提取与 owner／私密可见性（现测素材库）                                    | Docker、Sharp 和对应原生依赖；自动退出并清理临时服务                              |
| `npm run smoke:camera-media`                                                           | 本地合成 RAW／相机视频的真实探测、解码与转码                                                                       | FFmpeg、FFprobe、LibRaw／rawpy 运行环境；品牌／机型全面兼容性另验                 |
| `npm run mlx:test`                                                                     | MLX 宿主接口、token、输入预算与模型契约                                                                            | 受支持 Apple Silicon／Python／uv 环境；不等于图库语义质量或冷启动延迟测试         |
| `npm run test:library-integration -- --scale`                                          | 恢复后十万行隔离与查询规模检查                                                                                     | 临时数据库；不等于十万张真实原图处理或向量检索性能                                |
| `npm run performance:verify`                                                           | 十万图库、50MP 媒体内存与桌面缓存的性能契约                                                                        | 需要独立测试库及实际采集的测量文件；验证测量报告不是自动完成所有测量              |

`PHOTO_WORKBENCH_BASIC=1 npm run test:photo-smoke` 使用本地合成图片，验证真实 HTTP 登录与 Cookie、无会话族令牌／非法 Origin 拒绝、素材上传与列表、缩略图及元数据提取。CI 使用这一模式，不下载样本，也不验证实况、相机格式或恢复。完整 `test:photo-smoke` 使用校验和固定的公开样本；可选实况／相机开关见 `scripts/testing/photo-workbench.mjs` 与其验收记录。基础模式不能与这些扩展开关混用。

命名说明：`test:photo-smoke`、`test:photo-workbench`、`test:server-edits`、`scripts/testing/photo-workbench.mjs` 保留历史名称，现在冒烟测试的对象是素材图库；照片专属的 `test:photo-statistics`、`test:photo-map` 入口已随照片图库删除。编辑器相关名称（`photo-editor`、`photo-render-core`）里的 photo 指图片编辑，不是已退役的照片图库。

`smoke:auth` 与 `smoke:eagle` 会写入明确指定的本机实例，不能把它们当作上述自动隔离测试随意执行。没有对应环境授权时，使用临时 PostgreSQL／MinIO 与测试工作台。

## 关键失败路径覆盖

| 风险                         | 当前测试如何验证                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| 删除对象后数据库删除失败     | 真实 FK 阻断事务，确认资产、引用和 outbox 一起回滚；对象只在事务提交后消费                       |
| 对象删除中断或存储失败       | outbox 保留，重试成功后才确认；过期 purge 租约不能推进删除                                       |
| 隐藏私密项、跨 owner 访问    | 服务、HTTP smoke 与数据库复合 FK 分层验证；清空回收站遵守可见范围                                |
| 依赖失败永久排队             | 真实 PostgreSQL 验证失败链传播；重试与恢复路径单独覆盖                                           |
| 构建进程消失或旧 worker 晚到 | 两个并发数据库事务竞争同一构建，模拟过期时间再领取；旧租约发布失败且事务写入回滚，旧候选退休     |
| 原图替换后继续使用旧结果     | 验证旧任务租约、颜色、向量和金字塔回收意图在替换事务中失效；前端同时合并媒体版本与 rendition     |
| job 裁剪导致全库重复生成     | 保留当前派生结果、移除 job 后对账；缺事实的 completed job 才重排                                 |
| refresh 与退出并发           | 客户端认证 epoch 回归及真实 refresh family 事务竞争；其他独立登录保持有效                        |
| 上传／导入长时间中断         | 过期、耗尽重试、对象清理失败保留意图、NoSuchUpload 幂等与导入进度对账                            |
| 搜索中增删资源               | 删除上一页锚点并新增靠前资源，确认排序位置游标继续返回下一项；同时检查查询作用域                 |
| 迁移失败后启动写入服务       | 运行部署编排本身，模拟退出码失败、状态不可读和容器身份缺失，确认未调用启动；构建失败不停止原服务 |
| 照片退役迁移与清理           | 迁移只在 17 张照片专属表全部为空时删表；清理工具干跑只读、应用需双重确认、每步可续做             |

语义构建测试通过可控制的租约时间模拟 SIGKILL 后状态，不等于真实 OOM 注入。部署编排测试使用替代 Docker 执行器，真实 migration SQL 由独立 PostgreSQL 测试验证；没有在用户实例执行部署。

## 证据与限制

编辑器保存的服务端上传验收可运行 `PHOTO_WORKBENCH_BASIC=1 PHOTO_WORKBENCH_SERVER_EDITS=1 npm run test:server-edits`（先构建 API／worker／web）。它在独立数据库与 MinIO 中验证来源声明、独立副本、原文件不变与 worker 派生预览。浏览器编辑算法与本地相册保存另由编辑器组件／像素测试和开发入口验收；不能将此 HTTP 上传测试称为浏览器完整端到端测试。

- 不使用真实群晖图库、现用账号、生产数据库或对象存储做破坏性测试。数据操作先运行安全目标检查；独立测试脚本会再次检查其随机临时目标。
- 合成向量检验检索／隔离算法，不证明 2B 模型能准确理解真实中文图库。相机专有格式、真实最大文件、移动端触控与系统剪贴板还需要各自的代表性样本或原生环境。
- 浏览器组件测试不能替代实际网页／桌面验收；测试工作台也不能证明正式实例的数据迁移、机器容量或长时间稳定性。
- 真实媒体、模型缓存和截图放在被忽略的本地目录，不进入发行包。记录环境、样本来源、命令、结果和未验证项；不提交 token、Cookie、原片或数据库 dump。
- 新增测试应断言行为、权限和失败后的状态；不为每段可逆样式或文档文字增加镜像式断言。共享边界用 AST 反例门禁，持久化正确性优先使用真实数据库事务。

相关操作见 [相机兼容](camera-media.md)、[媒体内存](media-memory-operations.md)、[维护者指南](maintainer-guide.md)、[退役照片数据清理](operations-runbook.md)。
