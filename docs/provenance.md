# 代码来源与发布边界

SekerGallery 最初以 SekerChat 提交 `4361257a854232494f6279487e06a8e858f76ba0`
为行为参考，通过干净复制建立独立仓库并重新划定领域、认证、数据库和对象存储边界。
SekerChat 的 Git 历史、migration、运行时配置、数据、Cookie 和 secrets 均未迁入本仓库。

此后 SekerGallery 在自己的提交历史中独立演进。新 baseline migration 从空数据库生成，
运行时只接受 SekerGallery 专用数据库与 bucket；源码中的隔离断言用于阻止意外连接旧系统。

公开发布负责人必须确认自己有权按本仓库许可证发布相关实现以及 Logo、图标等资产。
第三方依赖、模型和二进制不因位于本仓库而改变其原许可证，详见 `THIRD_PARTY_NOTICES.md`。

SekerGallery 原创代码按 Apache-2.0 发布。
