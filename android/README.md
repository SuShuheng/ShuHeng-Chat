# 书蘅 Chat / Android
Android 本地壳与 iOS 共享 `web/`，不引入服务端。OCR 使用 APK 内置的 ML Kit 中文识别器（中文、英文与数字可混合识别），不下载 Google Play 服务模型。视觉模型仍直接收图，不走 OCR。
最低 API 26，目标 API 35。API 26 只表示可安装；涉及现代 JS/CSS 的设备需更新系统 WebView。

## 构建与隔离
先构建共用 web dist，再运行 `android/build-apk.sh`。构建使用 JDK 17、Gradle 8.11.1、Android SDK Platform 35 和 Build Tools 35.0.0，并检查 APK 内原生库架构与签名。GEM12 本地默认使用 x86_64 测试签名包；正式签名只允许 arm64-v8a，不提供 x86、x86_64 或 32 位 ARM 正式包。
正式签名使用 `APK_KEYSTORE`、`APK_KEY_ALIAS`、`APK_STORE_PASSWORD`，不写入仓库或日志。
`QA_CA_CERT` 是模拟器 TLS 测试专用参数，打开 WebView 调试并允许 QA 证书，只产出
`ShuHengChat-Android-qa-x86_64.apk`，绝不可外发。普通内测包不包含该证书且不可调试。仅需 CDP 时可在本机指定 `APK_INTERNAL_DEBUG=1`，不得用于正式签名。

## 更新源
`https://cnb.cool/sushuheng.top/pan/-/releases/download/APK/source.json`
结构为 `{"schemaVersion":1,"packageName":"top.sushuheng.seekdeck","versions":[...]}`。
版本行包括 version（显示版本）、versionCode（安卓整数构建号）、minSdk、size（精确字节数）、
sha256、downloadURL 及可选 notes。GitHub 正式包文件名为 `ShuHengChat-{version}.apk`；书蘅网盘只保留一个当前版本 APK，使用 `ShuHengChat-{version}-build{versionCode}.apk` 兼容旧版更新器。更新源不写入未实际发布的 `canonicalURL`。
上传安装包并验证可下载后再更新清单。应用不与 iOS 源交叉。
安装前校验包名、版本、哈希和签名，随后由 Android 安装界面确认。

## OEM 验收要求
ColorOS（OPPO）、HyperOS（小米）、OriginOS（vivo）、realme UI（真我）需分别用真机跑：
- 安装及签名相同的新构建覆盖安装，旧聊天和设置保留；
- HOME、切其它 App、锁屏下生成，通知不显示对话内容，回到页面结果连续；
- 从最近任务划掉与强行停止分别测试，不能重复发请求，保留已接收内容；
- 麦克风、定位、通知权限拒绝后仍可聊天；文件选择器、相册、分享正常；
- 竖屏、横屏、字体与键盘输入、三键及手势导航；代码预览不接触原生桥。
通用模拟器结果不能当作厂商真机结果。

## WebDAV
与 iOS 共用 v2 日志和加密格式。本地恢复密码使用 Android Keystore 加密保存；
联网只使用 HTTPS，跨源签名对象下载不携带 WebDAV 认证。切换地址时，复用已存的
密码发给不同的源需要再次确认。不会迁移或改写旧版同步库。
安卓模拟器回归使用 android/qa/test-webdav-device.mjs 和仅调试包信任的本机证书；
该测试独立验证加密字节、模拟已存在的 iOS 格式标记，并检查 Android 设置界面。
