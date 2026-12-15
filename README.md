<p align="center">
  <img src="ios/Resources/AppIcon.png" alt="书蘅 Chat 应用图标" width="108">
</p>

<h1 align="center">书蘅 Chat</h1>

<p align="center"><strong>把自己的 AI 模型带到 iPhone、iPad 和 Android。</strong></p>

<p align="center">
  用 Join 连接自己的 Magpie 网关，不用手动复制 API Key。<br>
  也可直连 DeepSeek 官方 API 或其他兼容服务。
</p>

<p align="center">
  <a href="https://github.com/SuShuheng/ShuHeng-Chat/releases/download/v0.2.1-build59-35/ShuHengChat-0.2.1-build59.ipa"><img alt="下载 iOS / iPadOS IPA" src="https://img.shields.io/badge/iOS_%2F_iPadOS-Download_IPA-4666D9?style=for-the-badge"></a>
  <a href="https://github.com/SuShuheng/ShuHeng-Chat/releases/download/v0.2.1-build59-35/ShuHengChat-0.2.1-build35.apk"><img alt="下载 Android APK" src="https://img.shields.io/badge/Android-Download_APK-20845D?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="#用-join-连接自己的-magpie">Magpie 快速开始</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="https://github.com/SuShuheng/ShuHeng-Chat/releases/tag/v0.2.1-build59-35">v0.2.1 发布说明与校验值</a> ·
  <a href="https://blogs-world.sushuheng.top/2026/12/11/shuheng-chat/">产品介绍</a>
</p>

## 用 Join 连接自己的 Magpie

已经在电脑或 NAS 上运行 [Magpie](https://github.com/yetone/magpie)？同一个网关也能供书蘅 Chat 使用。你不必逐个配置上游 API，也不必把供应商密钥复制到手机。

1. **准备网关**：在 Magpie 侧配置好模型，启用客户端可以访问的网关与 Join，并准备加入密码。
2. **在书蘅 Chat 加入**：打开 **设置 → 模型 → Magpie API → 通过 Join 登录**。填写网关的基础域名或 `IP:端口`（不用加 `/v1` 或 `/join`），选择 HTTP／HTTPS，输入加入密码，点击 **加入并保存 API Key**。应用通过网关为当前设备申请并保存专属 Key。
3. **选模型开始聊天**：在 Magpie 的模型目录同步并添加常用模型，再去 **设置 → 对话** 选为默认对话模型。之后新对话就能使用你自己网关里的模型。

> 在公网使用 HTTPS；HTTP 仅用于你信任的局域网。书蘅 Chat 是客户端，不提供公共 Magpie 网关、共享账号或模型额度。可用模型、工具和费用取决于你配置的服务。

## 界面预览

<table>
  <tr>
    <th width="33%">① 用 Join 接入网关</th>
    <th width="33%">② 对话中生成图片</th>
    <th width="33%">③ 选择常用模型</th>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/magpie-join-iphone.png" alt="iPhone：Magpie Join 网关设置，填写地址和加入密码" width="265"></td>
    <td align="center"><img src="docs/screenshots/image-chat-iphone.png" alt="iPhone：对话模型在正文后展示图片生成结果" width="265"></td>
    <td align="center"><img src="docs/screenshots/model-picker-android.png" alt="Android：对话模型选择菜单" width="265"></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/chat-ipad.png" alt="iPad：会话列表、聊天和右侧分支图" width="900"><br>
  <sub>iPad 横屏：在同一个界面看对话与分支。</sub>
</p>

<sub>截图来自 v0.2.0 的共用界面，使用浏览器模拟屏幕尺寸和演示数据，并非真机实拍。</sub>

## 聊天与智能代理

日常问答默认使用「聊天」。需要分步完成任务时，在「设置 → 对话」开启智能代理支持，新对话中点击麦克风左侧的模式按钮选择「智能代理」。第一条消息发出后，该对话的模式就固定了。

- **查看进度**：复杂任务可以由模型制定计划。点一下顶部进度胶囊，查看待执行、执行中和已完成的步骤。
- **查看页面**：智能代理使用独立浏览器。通过底部切换页面，观察代理操作，或打开卡片副本自己试用。聊天模式仍在右侧预览 HTML。
- **找回会话**：历史记录按智能代理、聊天分组，组内按时间排列，各组可单独收起。

## 不止是问答

| 使用场景 | 书蘅 Chat 能做什么 |
| --- | --- |
| **选一个合适的模型** | 接入 Magpie、DeepSeek 官方 API 或自定义服务；支持 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 等接口。 |
| **从查资料到出图** | 让对话模型按需发起网络搜索；配置兼容的 Magpie 图片路由后，可以在对话中生图、改图、查看、保存和分享结果。 |
| **接着原有思路探索** | 从任意历史轮次另开分支，在右侧分支图回看；预览回复中的 HTML 和 SVG，或把代码作为文件分享。 |
| **处理长文档** | 可按模型能力提交图片；PDF 等文档可用本机处理或已启用的 MinerU 服务解析。 |
| **跨设备续上对话** | 默认只在本机保存聊天。可选加密 WebDAV 同步会话和附件，iOS 与 Android 可加入同一同步库，不同步服务商 API Key 或应用设置。 |

文档解析、模型对话和工具调用会按设置把所需内容发给对应服务商。没有书蘅 Chat 的中转后端；服务商的数据留存以其自身政策为准。

## 下载与安装

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| iPhone / iPad | [下载 IPA](https://github.com/SuShuheng/ShuHeng-Chat/releases/download/v0.2.1-build59-35/ShuHengChat-0.2.1-build59.ipa) | 未签名；使用兼容的 [LiveContainer](https://github.com/LiveContainer/LiveContainer) 或其他你信任的侧载方式安装，不是 App Store 安装包。 |
| Android | [下载 APK](https://github.com/SuShuheng/ShuHeng-Chat/releases/download/v0.2.1-build59-35/ShuHengChat-0.2.1-build35.apk) | 已签名，ARM64，Android 8.0+。不同签名的旧安装无法直接覆盖。 |

[查看全部发布](https://github.com/SuShuheng/ShuHeng-Chat/releases) · [SH Market（IPA 更新源）](https://sushuheng.github.io/ipa-apps/) · [Android 更新源](https://cnb.cool/sushuheng.top/pan/-/releases/download/APK/source.json)

## 源码与反馈

- [`web/`](web/)：React / TypeScript 共用界面。使用 Node.js 22.12+，进入目录执行 `pnpm install --frozen-lockfile && pnpm type && pnpm build`。
- [`ios/`](ios/)：Swift 客户端。在具备相应 Darwin SDK 的 Swift / xtool 环境中，从仓库根目录运行 `bash scripts/build.sh`，签名另行处理。
- [`android/`](android/)：Android 客户端。构建 `web/dist` 后运行 `bash android/build-apk.sh`；参见 [Android 构建说明](android/README.md)。
- 更多内容：[WebDAV 同步格式](docs/webdav-v2.md) · [反馈问题](https://github.com/SuShuheng/ShuHeng-Chat/issues)。

书蘅 Chat 是独立客户端，并非 DeepSeek 或 Magpie 官方应用。共用界面源自 DeepSeek [chat-demo](https://github.com/deepseek-ai/chat-demo)，保留其 [MIT 许可](web/LICENSE)。本项目新增代码与美术不自动适用上游 MIT 许可，应用图标及第三方素材的说明见 [NOTICE.md](NOTICE.md)。
