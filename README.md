# 书蘅 Chat · ShuHeng Chat

面向 iPhone、iPad 和 Android 的多模型 AI 聊天客户端。基于 DeepSeek 官方 [chat-demo](https://github.com/deepseek-ai/chat-demo) 改造，双端共用聊天界面，并通过各自的原生层处理网络、文件、密钥保存与应用更新。

## 下载

| 平台 | 安装包 | 安装说明 |
| --- | --- | --- |
| iPhone / iPad | [ShuHengChat-0.2.0.ipa](https://github.com/SuShuheng/ShuHeng-Chat/releases/download/v0.2.0/ShuHengChat-0.2.0.ipa) | 未签名 IPA，需使用兼容的 LiveContainer 或侧载方案；不是 App Store 安装包 |
| Android | [ShuHengChat-0.2.0.apk](https://github.com/SuShuheng/ShuHeng-Chat/releases/download/v0.2.0/ShuHengChat-0.2.0.apk) | 已签名，ARM64，Android 8.0+；从此前同签名正式版本可尝试覆盖升级 |

[发布说明与 SHA-256](https://github.com/SuShuheng/ShuHeng-Chat/releases/tag/v0.2.0) · [SH Market（IPA 更新源）](https://sushuheng.github.io/ipa-apps/) · [Android 更新源](https://cnb.cool/sushuheng.top/pan/-/releases/download/APK/source.json) · [书蘅的博客](https://blogs-world.sushuheng.top/)

## 你可以用它做什么

- 接入 DeepSeek 官方 API、Magpie 或其他兼容服务；按服务商能力使用 OpenAI Chat Completions、Responses 或 Anthropic Messages。
- 流式对话、重试会话分支、图片和文档输入，以及模型支持时的搜索和图片工具。具体能力、价格和额度以你配置的服务商为准。
- 默认将对话保存在本机。可选 WebDAV 同步由客户端加密聊天数据，iOS 和 Android 可以使用同一同步库。服务商密钥和应用设置不在聊天同步范围内。

应用需要你自行准备模型 API 访问方式；安装包不含共享账号、API 额度或模型权重。文档解析、聊天或工具可能将相应输入提交给你选择的服务商；WebDAV 不是打包方提供的后端。

## 源码结构与构建

- web/：React / TypeScript 共用界面；在该目录运行 pnpm install --frozen-lockfile && pnpm type && pnpm build（Node.js 22.12+）。
- ios/：Swift 客户端；使用具备相应 Darwin SDK 的 Swift / xtool 环境，在仓库根目录运行 bash scripts/build.sh。产物为 ios/xtool/SeekDeck.ipa；侧载与签名另行处理。
- android/：Android 原生壳及共用 Web 资源打包；构建 web/dist 后运行 bash android/build-apk.sh。需要 JDK 17、Gradle 8.11.1、Android SDK Platform 35 和 Build Tools 35.0.0。可通过 ANDROID_SDK_ROOT、JAVA_HOME、GRADLE_BIN 指定工具链；见 [Android 构建说明](android/README.md)。
- [WebDAV 同步格式与兼容性](docs/webdav-v2.md)。

正式 Android 签名密钥、SDK 和本机环境不在仓库。自行构建的安卓包如果使用不同签名，不能覆盖官方签名的版本。

## 来源与版权

上游包含按 MIT 许可发布的 DeepSeek [chat-demo](https://github.com/deepseek-ai/chat-demo)（基于提交 cdf9617c5f265d58e0e1805635b2c10a3d41284d），原许可见 [web/LICENSE](web/LICENSE)。公开 Git 仓库不代表本项目新增代码或美术自动采用 MIT。素材与第三方声明见 [NOTICE.md](NOTICE.md)。
