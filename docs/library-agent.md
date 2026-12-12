# 整理审批（素材库 Agent 框架）

> 状态：现行 | 核验日期：2026-12-12 | 对应提交：`refactor/material-only-library`（删除照片模块的改造，尚未推送）

Agent 只提出申请，人在浏览器里审批，批准的动作经后台操作队列执行。代码在
`apps/api/src/eagle/agent/`，能力 id 为 `agent`（登记见 `apps/api/src/eagle/library-capabilities.ts`），
表为 `LibraryAgentPreference`、`LibraryAgentRequest`、`LibraryAgentRequestItem`、`LibraryAgentEvent`
（迁移 `20261206224500_library_agent`）。旧的照片 agent 与 `apps/photo-agent-mcp` 已随照片图库退役。

## 框架保证什么

- **申请不是执行**。Agent 提交一份申请（`kind` + `title` + 逐项 `assetId/value/rationale`）；
  请求类型校验每项 `value`，任何一项非法整份拒绝，不留下半份申请。申请持久等待审批，不自动过期。
- **范围冻结**。提交时每项冻结资产的 `mediaRevision`／`rowVersion`；批准执行时框架在事务内锁定
  资产行并复核快照，源已变化的项按过时拒绝，不静默套用新内容。
- **人在浏览器审批**。批准（整单或单项）入队为后台命令并返回 202，实际修改由独立 operations
  进程执行（命令 `LIBRARY_AGENT_REVIEW_BATCH`、`LIBRARY_AGENT_REVIEW`，撤销为 `LIBRARY_AGENT_UNDO`）；
  任务中心归 `APPROVALS` 族。取消与保存整理要求也是浏览器限定操作。
- **只追加流水**。提交、同意／拒绝、执行成功／失败、取消及撤销成功／失败写入只追加的
  `LibraryAgentEvent`；数据库禁止改写或删除流水，撤销也只是追加记录。
- **撤销可选**。请求类型声明了 `undo` 才能撤销；后续改动导致版本不匹配时拒绝不安全撤销。
- **无内置请求类型**。框架本身不注册任何 `kind`；没有功能注册时 `GET kinds` 返回空列表，
  提交未登记类型会被拒绝。整理审批页仍可用（要求编辑器 + 空申请列表）。

## 路由（`/api/eagle/agent`，见 `library-agent.controller.ts`）

| 方法与路径                                                                                       | 说明                                       | 谁可调用                     |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------ | ---------------------------- |
| `GET kinds`                                                                                      | 已登记请求类型及展示名                     | 会话或 PAT（read）           |
| `GET instructions` ／ `PUT instructions`                                                         | 读取／保存该账号的整理要求                 | 保存仅限浏览器会话           |
| `GET assets`、`GET assets/:id/preview`                                                           | 有界资源列表与当前授权的缩略图预览         | 会话或 PAT（read）           |
| `GET requests`、`GET requests/:id`、`GET requests/by-number/:number`、`GET requests/:id/history` | 申请列表、详情、按持久编号查询、只追加流水 | 会话或 PAT（read）           |
| `POST requests`                                                                                  | 保存一份申请，不执行任何修改               | 会话，或 PAT（read+suggest） |
| `POST requests/:id/review`、`POST requests/:id/items/:itemId/review`                             | 批准／拒绝，入队后台命令，返回 202         | 仅浏览器会话                 |
| `POST requests/:id/cancel`                                                                       | 取消待审申请                               | 仅浏览器会话                 |
| `POST requests/:id/items/:itemId/undo`                                                           | 撤销一项已执行修改（类型需支持 undo）      | 仅浏览器会话                 |

## 权限模型

- **浏览器会话**：可以做一切，包括审批、撤销、取消和保存整理要求；受同源 Origin 守卫约束。
- **PAT（个人访问令牌）**：scope 只有 `agent:read`（读取列表、预览、申请与流水）和
  `agent:suggest`（配合 read 提交申请）。PAT 不能审批、执行、撤销或取消——守卫是控制器上的
  浏览器主体检查，不是前端限制。旧 `photo:read`／`photo:suggest` scope 已不存在，旧令牌自然失去
  这部分授权。
- owner、私密可见性与回收状态沿共享图库边界复核；跨 owner 一律 404。
- **请求体预算**：`POST /api/eagle/agent/requests` 使用独立的 JSON 预算
  `EAGLE_AGENT_REQUEST_BODY_LIMIT`（默认 2mb）。它保护 API 进程缓冲请求体的内存，不是条数上限；
  达到预算时返回 413，Agent 应拆成多份申请。其余路由保持默认解析。

## 网页入口

素材图库侧栏的「整理审批」（`apps/web/src/components/eagle/LibraryAgentReview.tsx`）：
顶部是可保存的整理要求编辑器，下方是申请列表与逐项审批。没有功能注册请求类型时列表为空。

## 接入 MCP

MCP 服务在 `apps/library-agent-mcp`（`@sekereagle/library-agent-mcp`，stdio）。它只接受显式的
loopback、无路径无凭据的 `SEKEREAGLE_AGENT_URL`；PAT 从当前用户拥有、权限 0600 的独立文件读取
（`SEKEREAGLE_AGENT_PAT_FILE`，POSIX 权限语义），或直接用 `SEKEREAGLE_AGENT_PAT` 环境变量；
两者只能设一个。它不自行读 `.env`，不连接数据库或对象存储。

```json
{
  "mcpServers": {
    "sekereagle-library-agent": {
      "command": "node",
      "args": ["/absolute/path/to/SekerGallery/apps/library-agent-mcp/main.mjs"],
      "env": {
        "SEKEREAGLE_AGENT_URL": "http://127.0.0.1:YOUR_TEST_PORT",
        "SEKEREAGLE_AGENT_PAT_FILE": "/absolute/private/path/library-agent.pat"
      }
    }
  }
}
```

可用工具：`library_kinds`、`library_instructions`、`library_list`、`library_preview`、
`library_request_history`、`library_request_submit`。没有批准、执行、撤销或取消的 MCP 工具；
判断标准和理由由 Agent 提供，系统只验证作用域、类型、快照和执行边界。

## 如何新增一种请求类型

一个功能只需要写一个 `LibraryAgentRequestKind` 并注册进 `LibraryAgentRequestKindRegistry`；
提交、快照冻结、审批命令、流水和撤销编排全部复用框架。字段：

- `kind`：稳定的小写 snake_case（`^[a-z][a-z0-9_]{0,63}$`，与数据库 CHECK 一致），全局唯一。
- `label`：审批页展示名。
- `validate(value)`：校验一项的值；非法抛 `BadRequestException`。
- `apply(tx, { ownerId, asset, value })`：在操作事务内修改一个已批准资产；调用前框架已锁行并
  复核提交时的快照，之后框架负责递增行版本，`apply` 不要自己递增。可以返回被替换的旧值，
  框架随 item 保存并交给 `undo`。
- `undo(tx, { asset, record })`（可选）：把 `apply` 返回的旧值放回去；没有 `undo` 的类型不可撤销。

示例（完整可运行版本见 `scripts/testing/library-agent.test.mjs` 的 `set_rating` 测试类型）：

```ts
const ratingKind: LibraryAgentRequestKind = {
  kind: 'set_rating',
  label: '设置评分',
  validate(value) {
    if (
      !value ||
      typeof value !== 'object' ||
      !Number.isInteger(value.rating) ||
      value.rating < 1 ||
      value.rating > 5
    )
      throw new BadRequestException('评分必须是 1 到 5 的整数。');
  },
  async apply(tx, { asset, value }) {
    const before = await tx.eagleAsset.findUniqueOrThrow({
      where: { id: asset.id },
      select: { rating: true },
    });
    await tx.eagleAsset.update({ where: { id: asset.id }, data: { rating: value.rating } });
    return { rating: before.rating };
  },
  async undo(tx, { asset, record }) {
    await tx.eagleAsset.update({ where: { id: asset.id }, data: { rating: record.rating } });
  },
};
registry.register(ratingKind);
```

登记后：`GET kinds` 列出该类型，Agent 按其 `value` 形状提交申请，人在整理审批页批准，
operations 执行 `apply`；测试用 `npm run test:library-integration` 验证整批入队与执行的事务成本。
