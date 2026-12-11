# 书蘅 Chat：WebDAV v2 无覆盖同步

## 数据边界

- 旧版 v1 目录及状态只由旧协议读写；不能用 v2 的失败或空列表触发回退写入。升级启用前预览导入，不删除、改名或覆盖旧数据。v2 不同步 API 密钥或配置。
- v2 使用独立目录。每个事件和附件对象有独立名称，以库密钥验证内容。设备本地加密；只允许通过 HTTPS 向设置的服务上传。下载跨主机时不给 CDN WebDAV 凭据；下载内容必须完整通过密文校验。
- 创建与加入分开。首台设备生成随机库 ID 和恢复密码派生材料，之后的设备选择既有库。若远程同时出现多个初始化标识，不猜测哪个是正确的，也不自动合并不同密钥的库。先暂停，等用户选定，同一库只读写自己的命名区。
- 完成一轮才入队。保存时记录本地内容实际基于哪些远程版本，不能在发送前重新把没见过的远程版本塞进父列表。断线时本机保留待发项，重试沿用事件 ID 并复核服务端内容；先验证附件，再公布事件。

## 合并与恢复

- 目录列表可能暂时遗漏条目。客户端已校验的事件集合只增不减，主动补取已知缺失父项；未知父项、损坏内容不可被当作空库或删除信号。
- 同一会话的并行改动都保留，按稳定规则选主记录；另一份用稳定 ID 展示为分支。投影远端分支不标记成本机编辑，防止每次同步重复上传；仅用户真正编辑才生成新事件。并行删除与编辑时，主记录保持删除，编辑内容保留为可恢复分支。
- 对本机落盘及发件确认使用版本戳，拒绝用迟到结果覆盖用户这期间继续写入的内容。缺失附件阻止发布，不静默上传缩水版。
- 不依赖共享队列、时钟先后或服务端 ETag 条件写入。

## 启用前验证

1. 模拟两台设备同时初始化、同时编辑、重复投递、网络中断、文件夹漏列/反序、附件缺失及删除冲突。重复同步不增加分支或覆盖文件。
2. 用隔离测试目录分别验证 123 云盘和 fnOS 的列目录、上传、下载、跳转、可见延迟。两个设备需互相发现并合并；不把单次 API 返回成功当作兼容结论。
3. 使用只读旧库快照验证预览和迁移，证明旧库未改，断电重启后仍能续传。正式同步启用前不自动改动用户业务数据，不打包或发布。

开发分支已提供并列的旧版、新建新版与加入新版选项；准备新版不会自动迁移旧库。新版仍须在 123 云盘和 fnOS 的真实空目录验收，模拟结果不表示真实端点已通过。

### Unified setup (following Build 27)

Settings now exposes a single switch. Turning it off pauses local polling without
removing verified credentials. Turning it back on resumes a previously bound
journal. New connections list the dedicated v2 namespace first: a verified
library marker opens the existing library, a verified empty namespace can be
initialized, and unknown contents without a marker stop setup. A formerly bound
namespace is never silently re-created. Legacy state is not read, migrated,
overwritten or deleted by this flow. Joining and initial local/remote merge
remain separate, so checking a connection does not publish chats.

The password and recovery phrase are saved in the device-only Keychain after
validation. Existing Build 27 setups stored only derived recovery material,
so the original phrase cannot be displayed unless entered again. Secret-reveal
actions are foreground-only, scoped, and not recorded in diagnostics. Synthetic
browser tests run with \`scripts/test-chat-sync-unified.cjs\`. They are separate
from on-device acceptance with actual providers.

Build 28 applies address and remote-directory changes independently on blur or
Enter. The old sync finishes before validation; a failed check keeps the
previous endpoint. Keychain values are reused locally, and sending the saved
WebDAV password to a different HTTPS origin requires explicit confirmation.
