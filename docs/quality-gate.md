# 书蘅 Chat 发布前回归门禁

仓库根目录 `.github/workflows/quality.yml` 在拉取请求、推送 main 或手动触发时运行。它只构建和测试，不签名、部署或打包安装包。关键测试失败、超时或缺少工具都应视为未通过；上架前应确认目标提交的门禁，而不是使用上个提交的成功结果。

- Web：锁定依赖、类型检查、生产构建，随后检查 WebDAV 日志不变量和浏览器回归。浏览器夹具只用模拟数据，覆盖重试、会话分支、检索、生图派发和结果回传、后台恢复、WebDAV、账单日期与更新、附件解析。
- iOS：直接编译应用的 Swift 解析器及持久化组件进行原生契约测试。
- Android：直接编译应用的 Java 契约，验证实际原生代码的输入输出而不是仅验证模拟 WebView。

本地使用相同入口：

```sh
pnpm --dir web install --frozen-lockfile
pnpm --dir web run type
pnpm --dir web run build
bash scripts/test-journal-regressions.sh
# 用与 playwright-core@1.57.0 匹配的 Chromium；NODE_PATH 指向已安装的测试工具。
NODE_PATH=/path/to/test/node_modules node scripts/regression-gate.cjs web/dist /path/to/chromium
bash scripts/test-ios-regression-gate.sh
JAVA_HOME=/path/to/jdk bash android/qa/test-magpie-billing.sh
JAVA_HOME=/path/to/jdk ANDROID_HOME=/path/to/sdk bash android/qa/test-mineru-transport.sh
```

浏览器夹具应等应用创建自己的 IndexedDB 后再写模拟数据，不指定数据库版本，不自己创建旧版本数据结构。这样测试失败时反映应用或夹具真正的不兼容，而不是固定版本号过期。

这套门禁不代表真实设备已验收。涉及系统后台限制、相机权限、厂商文件选择器、WebDAV 服务端差异或系统安装界面的变更，发布前仍需在相应的平台/服务验证，不能用浏览器夹具替代。
