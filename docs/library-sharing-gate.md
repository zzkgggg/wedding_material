# 图库边界与能力归属门禁

> 状态：现行 | 核验日期：2026-12-17 | 对应提交：基于 `262a391d` 的访谈 V2 变更

现行契约见[架构北极星](architecture.md#north-star)。本文件描述可执行的门禁范围；历史变更保存在归档。上线状态只读[现用运行](operations-runbook.md)。

## 一个图库的边界

访谈稿及批注只属于婚策项目，没有图库共享写入口。婚策问卷来自独立授权收件箱，没有素材生命周期，故在 model-ownership 登记 wedding 域。该域不挂入图库 provider、不接受素材连接令牌、不创建第二种图库；独立进程与注册缺失须触发门禁。

产品只有素材库（`LibraryMode = MATERIAL`，`/api/eagle`）。上传、资源读写、回收、筛选、搜索、缩略图、选择、查看器及操作回执是唯一一套实现；照片图库的领域服务（人物、地图、摄影统计、照片 agent、跨模式发送）已随代码删除，数据库里的照片行由退役清理工具单独处理。

允许按能力提取目录、hook、应用服务或provider。新抽象必须明确持久状态归属、依赖方向和唯一写入口；禁止的是复制事实、权限或写入规则，而不是类或文件增加。共享provider按`library-capabilities.ts`的能力登记装配，每个能力登记的 `modes` 必须恰好是 `['MATERIAL']`。

模式token是必需依赖；漏装配必须启动失败，不允许可选或默认回退。控制器只声明一次，不再被子类继承。

## 静态门禁与每条规则防的事故

`npm run architecture:check`（`scripts/architecture/check-library-sharing.mjs`）扫描 `apps/web/src`、`apps/api/src`、`apps/worker/src`、`packages/*/src` 与 Prisma schema（其中 `*.test.*` 只受 `retired-native-clients` 约束）；反例在 `scripts/architecture/library-sharing.test.mjs`，由 `npm run test:architecture` 执行。每条规则都有“违规会失败”的反例测试，被守护文件消失时门禁同样失败（`required-source`），不会静默跳过。

| 规则                          | 检查内容                                                                                                                                                                                                                                                                                                                              | 防的事故                                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `retired-photo-library`       | 源码不得出现 `'PHOTO'` 字面量、`LibraryMode.PHOTO`、`/photos` 或 `/api/photos` 路由字符串、`photo:read`／`photo:suggest` token scope，不得 import `photos/` 目录或 `photo-management-api`，schema 不得重新出现已退役的照片模型（`EaglePhoto*`、`EagleLibraryTransfer`、`EagleAssetTransferFacts`）                                    | 照片图库已退役；这些字符串若回来，等于从侧门重建第二个图库（一条旧路由、一个旧 token scope 或一次旧模块 import 就能把双模式代码拉回来）                  |
| `retired-native-clients`      | 源码与测试不得出现 `sekerDesktop`（全局或 `window` 属性）、`sekereagle-media:` 协议、`sekereagle:back` 事件、`data-mobile-back`、`useMobileBack`/`consumeMobileBack`/`registerMobileBack`、`desktop/bootstrap` 路由（含 `@Controller('desktop')`）、`SekerEagleAndroid` UA 标记、`X-SekerEagle-Desktop-Cache` 头，不得依赖 `electron` | 安卓与桌面客户端已删除；这些入口若回来，等于从侧门重新接入原生客户端桥接（一个全局、一条旧路由、一个返回键事件或一个 UA 判断就能把原生客户端桥接拉回来） |
| `library-mode-enum`           | schema 的 `LibraryMode` 必须恰好保留 `MATERIAL` 与 `PHOTO` 两个值                                                                                                                                                                                                                                                                     | 这是唯一允许 `PHOTO` 字面量出现的地方：既有数据行和退役清理工具要按 `libraryMode = 'PHOTO'` 读到照片数据，删掉枚举值会破坏读取与清理                     |
| `inherited-controllers`       | `apps/api/src` 任何类不得 `extends` 另一个 `*Controller`                                                                                                                                                                                                                                                                              | 旧照片图库靠“空继承”子类整套路由挂到 `/photos`；子类化控制器会让第二个图库不写任何方法就复刻全部写路径                                                   |
| `operations-background-host`  | 上传恢复与维护只能在 operations 宿主（`asset-operation-executor.ts` 的 `createAssetOperationBackground`）显式装配并启动；装配必须是唯一 MATERIAL 库，不得再出现 PHOTO 键；`EagleUploadRecoveryService`／`EagleMaintenanceService` 的构造与 Nest 生命周期不得自启定时器                                                                | 防止后台轮询悄悄回到 API 进程（AGENTS「后台必须是独立进程／队列」）；也防止宿主装配退回双模式                                                            |
| `required-source`             | schema、eagle 模块、operations 执行器、agent 三件套、上传恢复／维护服务、数据库批次路径等被守护文件必须存在                                                                                                                                                                                                                           | 被守护文件改名或移动时门禁必须报错，而不是因为读不到目标而静默通过                                                                                       |
| `capability-ownership`        | 每个能力 `modes` 恰为 `['MATERIAL']`；provider 与持久表唯一归属；`model-ownership.ts` 与 schema 双向对应；无未知或循环依赖                                                                                                                                                                                                            | 防止一个 provider/表出现两个主人、能力漏登记或第二模式登记回来                                                                                           |
| `mode-assembly`               | `LIBRARY_MODE` 注入必须必需，不得可选或带默认值                                                                                                                                                                                                                                                                                       | 可选注入会把“漏装配”变成静默回退默认模式，边界检查失效                                                                                                   |
| `server-persistence-boundary` | 浏览器与 `library-core` 不得依赖 `library-persistence`／`@prisma/client`                                                                                                                                                                                                                                                              | 防止数据库实现进入浏览器包或纯规则包                                                                                                                     |
| `shared-photo-render`         | 编辑器的浏览器入口只 re-export `photo-render-core` 的四个共享实现                                                                                                                                                                                                                                                                     | 防止出现第二套像素／裁剪／水印实现；`photo-render-core` 是共享图片编辑渲染包（名称里的 photo 指图片编辑，不是已退役的照片图库）                          |
| `database-batch-budget`       | 五个已登记持久化路径禁止裸 500／512 批次目标及其简单别名                                                                                                                                                                                                                                                                              | 防止旧的裸批次写法回归；预览解码槽位、S3 分片等无关协议不受影响                                                                                          |
| `runtime-boundary`            | 包不反向依赖应用、应用之间不交叉依赖、纯包不做 Node IO                                                                                                                                                                                                                                                                                | 防止领域规则反向依赖 Controller、React、Prisma 或 S3 细节                                                                                                |
| `parse-error`                 | 被扫描文件必须能解析                                                                                                                                                                                                                                                                                                                  | 防止门禁在语法错误文件上漏检                                                                                                                             |

静态检查是已登记边界的证据，不证明任意程序等价。扩展允许范围时同时补反例：未登记服务、第二套写路径、非法依赖不能因为文件换名而通过。

## 运行时与数据库契约

模式缺失装配反例要求失败。认证／跨owner404、私密、媒体版本、租约、回收及并发发布由原API和隔离数据库测试验证；不把这些测试换成静态字符串匹配。

时段规则的JS／SQL等价测试覆盖跨午夜、相等端点、边界时刻和非法设置。Prisma枚举与纯规则登记对照，防新增任务只改一端。OpenAPI生成产物检查进入CI，客户端优先复用共用协议类型，按实际响应逐步补齐schema，不凭一次生成声称所有端点已有类型保障。

核心响应契约测试要求列表、详情、回收站及操作回执引用具名schema，并核对必需字段、空值与存储／owner字段边界。网页使用生成的资源与回执类型，领域操作DTO对照`library-core`协议；生成物必须与实际控制器同步。选择／预览／元数据草稿回归覆盖跨作用域清理、互斥预览、分页增量保留选择及过期保存回执。

## 本地与 CI

常驻读取修订继续属于共享资源读取能力：语义成员／分数使用既有读取修订与日志交接，不能复制媒体队列或向量事实。回归须验证后台阻塞不阻塞已就绪读取、提交后隐私／删除／新增立即可见、语义活动快照切换与完整分页、增量关系读取的真实扫描量。无变更热请求只检查一条提交修订，不加载语义成员。

常用信息读取候选复用唯一 `AssetSearchWhere` 字段／关系登记及 SQL 语义，不替换原服务。`EagleLibraryReadState`／`EagleLibraryReadChange` 归资源读取能力，记录事务修订与受影响 ID，不拥有资源生命周期；读取宿主仅在独立入口启动，API 中不自动启动。反例测试继续覆盖模式遗漏、独立后台宿主装配和未登记持久模型；内存与真实 SQL 的 NULL／关系／排序／分页等价由数据库测试证明。

运行`npm run architecture:check`、`npm run test:architecture`及完整`npm run ci:check`。API成品镜像发布仍须独立启动验收，历史升级和完整恢复仍须真实隔离数据库，门禁通过不自动授予生产发布或数据操作权限。

## 基础颜色筛选共用约束

图库复用 `library-core/color-search`、`color-palette` 和唯一 SQL 适配器；没有模式专属 provider 或提取器。`AssetSearchWhere.colorMatch` 必须通过 `findSearchAssets`、`countSearchAssets` 或颜色分页适配器执行；Prisma 仅用于保留权限条件的当页投影。`scripts/testing/color-search.mjs` 以真实隔离数据库核验数值、布尔组合、权限、媒体版本、前后分页及六万项代价。

## 架构效率优化的执行宿主约束

上传恢复与维护保持原能力和持久事实归属，共享provider在HTTP模块中只提供领域入口；独立operations显式装配后台宿主并负责启动、续行与排空。共享装配不等于允许API模块生命周期执行后台业务。门禁及反例须覆盖自动启动业务定时器、未登记的后台宿主和第二套恢复状态；保留独立执行器与worker正常租约心跳，不粗暴禁止setInterval。

本轮穷尽操作登记和语句分批门禁只约束已列明的执行路径，不全仓禁止500／512或所有定时器。反例验证漏登记、陌生直接准入、裸批次回归及API后台自动启动。

## 数据库批次门禁的边界

五个已登记持久化路径禁止500／512裸目标、直接本地别名、旧OPERATION_DB_BATCH_SIZE导入别名及简单传递别名。它防止旧写法回归，不证明未知size、跨函数数据流或未登记文件的预算。命名预算的字段宽度、固定绑定、Prisma隐含参数仍须真实数据库边界与审查共同证明；新增路径要决定是否扩展登记并补反例。详细范围和验收契约见后续修复。

## 界面提交变化边界

`WorkspaceChangesController`／`WorkspaceChangesService`是AppModule中的单实例认证传输适配器，聚合提交失效标记；它不归属资源写入、不替换共享业务provider、不启动业务轮询。唯一数据库监听消费原事务的语句级NOTIFY，只有内存变化计数，断联503及新epoch整体校准由真实数据库提交／回滚／重连测试验证。监听适配器只依赖通用协议与数据库，不导入已退役的照片实现。数据库源表仍由原能力登记拥有；不新增持久模型。静态反例与运行时回归须覆盖主体／私密隔离、隐藏窗口及多观察者合并；不能用单元测试冒充提交顺序或六万项写入成本验证。

读取扩展装配：`library-reader.ts` 只装配素材库的共用读取索引、存储和客户端，不导入已退役的照片事实 SQL 或统计／人物处理器。语义路径复用持久匹配及已有分数，不拥有模型推理或业务写入。

读取收益复核继续共用唯一客户端与规则协议，动作开关、有限指标和故障避让不引入provider替换。真实隔离HTTP回归验证默认SQL、显式全读取器和按动作策略返回一致，并检查管理员诊断401／403。该回归随完整`test:library-integration`执行，本地耗时不代替NAS收益验收。

## 后台命令扩展

操作能力拥有唯一LibraryCommandRegistry及共享命令注册器，命令仍使用原operation/item表、领取、租约与publishMetadataBatch。各能力只提供领域处理器与显式装配；不得覆盖共享控制器或新增第二套队列。元数据处理器复用原事务。反例必须拒绝未知命令、错误协议与HTTP自动执行。受理和后台执行成本分别测量，持有业务锁时受理仍须完成。
