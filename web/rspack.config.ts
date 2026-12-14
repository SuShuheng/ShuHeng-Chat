import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@rspack/cli'
import { rspack, type Configuration } from '@rspack/core'

const dev = process.env.NODE_ENV !== 'production'
const targets = ['chrome >= 105', 'edge >= 105', 'safari >= 16', 'firefox >= 110']
const root = path.dirname(fileURLToPath(import.meta.url))
const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
) as { version: string }

const cssLoader = {
  loader: 'builtin:lightningcss-loader',
  options: { targets },
}

type ConfigOptions = {
  /** 公开 API 的地址，注入为 __API_ORIGIN__ */
  apiOrigin?: string
  /** 开发服务器配置，支持本地接口代理 */
  devServer?: Configuration['devServer']
}

/** 创建构建配置，支持自定义 API 地址和开发服务器选项 */
export const createConfig = ({
  apiOrigin = 'https://api.deepseek.com',
  devServer,
}: ConfigOptions = {}): Configuration => ({
  mode: dev ? 'development' : 'production',
  entry: './src/main.tsx',
  output: {
    path: path.resolve(root, 'dist'),
    // 运行时按当前脚本地址推导资源路径，file:// 下异步 chunk、字体都按相对位置加载
    publicPath: 'auto',
    filename: 'static/js/[name].[contenthash:8].js',
    chunkFilename: 'static/js/async/[name].[contenthash:8].js',
    cssFilename: 'static/css/[name].[contenthash:8].css',
    cssChunkFilename: 'static/css/async/[name].[contenthash:8].css',
    assetModuleFilename: 'static/media/[name].[contenthash:8][ext]',
    clean: true,
  },
  devtool: dev ? 'cheap-module-source-map' : false,
  // 开发模式预编译异步模块，保持首次加载代码高亮和公式时的页面状态
  lazyCompilation: false,
  resolve: {
    extensions: ['.tsx', '.ts', '.js'],
    // 将 .js 导入路径解析到同名 .ts、.tsx 或 .js 文件
    extensionAlias: { '.js': ['.ts', '.tsx', '.js'] },
  },
  module: {
    // CSS Modules 使用默认导出：`import styles from './x.module.css'`
    parser: { 'css/module': { namedExports: false } },
    generator: { 'css/module': { localIdentName: '[local]-[hash:6]' } },
    rules: [
      { test: /\.module\.css$/, type: 'css/module', use: [cssLoader] },
      { test: /\.css$/, exclude: /\.module\.css$/, type: 'css', use: [cssLoader] },
      {
        test: /\.(j|t)sx?$/,
        exclude: /[\\/]node_modules[\\/]/,
        loader: 'builtin:swc-loader',
        options: {
          jsc: {
            parser: { syntax: 'typescript', tsx: true },
            transform: { react: { runtime: 'automatic', development: dev } },
            externalHelpers: true,
          },
          env: { targets },
        },
        type: 'javascript/auto',
      },
      { test: /\.(woff2?|ttf)$/, type: 'asset/resource' },
    ],
  },
  plugins: [
    // 经典 defer 脚本支持 file:// 页面的资源加载
    new rspack.HtmlRspackPlugin({
      template: './src/index.html',
      scriptLoading: 'defer',
      meta: { 'application-version': version },
    }),
    new rspack.DefinePlugin({ __API_ORIGIN__: JSON.stringify(apiOrigin) }),
    new rspack.CopyRspackPlugin({
      patterns: [
        // Same four local illustrations used by the native resume overlay.
        ...[1,2,3,4].map(i => ({
          from: path.resolve(root, '../ios/Sources/SeekDeck/ResumeStickers/resume-' + i + '.png'),
          to: 'static/billing/resume-' + i + '.png',
          toType: 'file' as const,
        })),
        { from: path.resolve(root, 'LICENSE'), to: 'LICENSE', toType: 'file' },
        { from: path.resolve(root, 'src/services/chat/preview-cdn-catalog.json'), to: 'preview-cdn-catalog.json', toType: 'file' },
        { from: path.resolve(root, 'src/components/code/preview-fit.txt'), to: 'preview-fit.txt', toType: 'file' },
        { from: path.resolve(root, 'src/components/code/preview-controller.txt'), to: 'preview-controller.txt', toType: 'file' },
        {
          from: path.resolve(root, 'src/components/code/vendor/three-r160.module.js'),
          to: 'preview-three-r160.txt',
          toType: 'file',
          transform: (bytes) => {
            // One local JS module shared by both CDN aliases. Keep the document's
            // original bytes, and register the import map before its scripts.
            const source = bytes.toString('base64')
            return '<script>(()=>{const bytes=Uint8Array.from(atob("'+source+'"),c=>c.charCodeAt(0));'+
              'const local=URL.createObjectURL(new Blob([bytes],{type:"text/javascript"}));'+
              'const map=document.createElement("script");map.type="importmap";map.textContent=JSON.stringify({imports:{'+
              '"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js":local,'+
              '"https://unpkg.com/three@0.160.0/build/three.module.js":local}});'+
              'document.currentScript.after(map);})();</script>'
          },
        },
        {
          from: path.resolve(root, 'src/components/code/vendor/three-r158.classic.js'),
          to: 'preview-three-r158.txt',
          toType: 'file',
          transform: (bytes) => {
            const source=bytes.toString('utf8')
            // This licensed classic distribution is injected as inline code,
            // without adding a permitted script origin to the sandbox.
            if (/<\/script/i.test(source)) throw new Error('Unsafe bundled classic script terminator')
            return '<script>'+source+'</script>'
          },
        },
        { from: path.resolve(root, 'src/components/code/vendor/three-r158.LICENSE'), to: 'licenses/three-r158.txt', toType: 'file' },
        { from: path.resolve(root, 'src/components/code/vendor/three-r160.LICENSE'), to: 'licenses/three-r160.txt', toType: 'file' },
      ],
    }),
  ],
  performance: { hints: false },
  devServer: { port: 8090, ...devServer },
})

// eslint-disable-next-line import/no-default-export
export default defineConfig(createConfig())
