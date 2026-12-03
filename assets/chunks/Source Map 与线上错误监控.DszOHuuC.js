const n=`# Source Map 与线上错误监控

[[toc]]

> [!TIP]
> 线上报错最怕看到这种堆栈：\`TypeError: Cannot read properties of undefined (reading 'id') at index-a8f3c2.js:1:48213\`。<br/>
> 压缩后的代码只有一行几十万列，行列号对开发毫无意义。Source Map 是唯一能把这段坐标翻译回源码的凭据，而它同时也是最容易泄露源码的文件。

## 一、压缩后的报错等于没有报错

构建工具做三件事：去空白、改短变量名、把模块合并成一两个 chunk，整个文件最后变成一行。\`1:48213\` 只能说明「大概在文件中间偏后」，排查只能靠猜关键字、比对最近的提交、本地复现，成功率很低。接上 Source Map 之后，同一条报错会变成 \`src/pages/order/detail.vue:128:17\`，还能直接看到那一行源码。差别不是「好看一点」，而是从不可查变成可查。

## 二、四种 sourcemap 输出方式

| 配置 | 产物 | JS 末尾带注释 | 典型用途 |
| ---- | ---- | ------------- | -------- |
| \`sourcemap: true\` | 独立的 \`.map\` 文件 | 是 | 预发、内部环境 |
| \`sourcemap: 'hidden'\` | 独立的 \`.map\` 文件 | 否 | 生产推荐 |
| \`sourcemap: 'inline'\` | base64 以 data URI 塞进 JS 末尾 | 是（data URI 注释） | 单文件库、特殊调试 |
| \`sourcemap: false\` | 无 | 无 | 对外分发的 SDK |

Webpack 侧对应的 \`devtool\` 取值是 \`source-map\`、\`hidden-source-map\`、\`inline-source-map\`、\`false\`，语义一致。

\`\`\`js
// vite.config.js
import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    // 生成 .map 但不写 sourceMappingURL 注释
    sourcemap: 'hidden',
  },
})
\`\`\`

取舍只有两条线：**要不要让浏览器自动加载**，**要不要让源码离开构建机**。

- \`true\` 方便，DevTools 直接可用，等于把 \`src\` 公开，生产不要用；\`'hidden'\` 只是不写注释，浏览器不会主动去拉，配合「上传后删除」才是标准做法。
- \`'inline'\` 把 map 转成 base64 以 data URI 注释拼在文件末尾，产物里会多出一条 \`//# sourceMappingURL=data:...\`，DevTools 能直接还原，等于源码随包发给了每个访问者；体积还可能翻倍，只适合单文件 SDK 调试。
- \`false\` 最干净，也彻底放弃线上定位能力，适合对外发布的组件库。

Webpack 还有个折中选项 \`nosources-source-map\`：保留行列映射但不写 \`sourcesContent\`，堆栈能还原到文件和行列，看不到源码上下文，泄露风险小一些。

> [!WARNING]
> \`'hidden'\` 只是「不告诉浏览器去哪找」，不是「别人拿不到」。文件名可预测，\`index-a8f3c2.js\` 对应的就是 \`index-a8f3c2.js.map\`，只要文件还在 \`dist\` 里并被部署出去，就等同于公开。

## 三、为什么 \`.map\` 不能公开部署

map 里的 \`sourcesContent\` 保存的是**构建前的完整源码**，包含注释、接口地址、内部字段名、还没上线的功能开关，TypeScript 项目连类型定义一起带出去。

泄露路径很朴素：控制台看到报错文件 \`index-a8f3c2.js\`，顺手访问 \`/assets/index-a8f3c2.js.map\`，拿到整个 \`src\` 目录。

所以生产环境的正确姿势是三步：**构建时生成 map、上传到错误平台、从产物里删掉**。缺一步都等于没做，只上传不清理是最常见的半成品。CI 里把下面这条命令当断言，有输出直接失败，比事后补救可靠得多。

\`\`\`bash
# 兜底检查：产物里不应该残留任何 .map
find dist -name '*.map'
\`\`\`

## 四、把 map 上传到错误平台

### 4.1 Sentry 的 Vite 插件

\`\`\`js
import { sentryVitePlugin } from '@sentry/vite-plugin'

export default defineConfig({
  build: { sourcemap: 'hidden' },
  plugins: [
    sentryVitePlugin({
      org: 'your-org',
      project: 'your-project',
      authToken: process.env.SENTRY_AUTH_TOKEN,
      release: { name: process.env.APP_VERSION },
      sourcemaps: {
        assets: './dist/**',
        filesToDeleteAfterUpload: './dist/**/*.map',
      },
    }),
  ],
})
\`\`\`

\`authToken\` 只从环境变量读。写在配置文件里再提交上去，等于把上传权限公开了；本地不设置这个变量时，插件会自动跳过上传。

\`filesToDeleteAfterUpload\` 这类字段在不同大版本之间改过名字，升级插件后要对着文档核对，别想当然沿用旧配置。

### 4.2 sentry-cli 手动上传

不想往构建配置里塞插件，也可以在流水线里单独跑一步：

\`\`\`bash
export APP_VERSION="$(git rev-parse --short HEAD)"

sentry-cli releases new "$APP_VERSION"

sentry-cli sourcemaps upload \\
  --org your-org \\
  --project your-project \\
  --release "$APP_VERSION" \\
  --url-prefix "~/assets" \\
  ./dist/assets

sentry-cli releases finalize "$APP_VERSION"
\`\`\`

\`--url-prefix\` 最容易配错。它要和浏览器实际请求 JS 的路径对上：线上地址是 \`https://www.example.com/assets/index-a8f3c2.js\`，前缀就写 \`~/assets\`；走 CDN 且路径不同时，前缀跟着改。前缀不匹配时上传会「成功」，但堆栈一条都还原不出来。

## 五、错误捕获的几个入口

### 5.1 window 层面的兜底

\`\`\`js
window.addEventListener('error', (event) => {
  // 图片、script 加载失败也会触发 error，但没有 event.error
  if (!event.error) return
  report(event.error)
}, true)

window.addEventListener('unhandledrejection', (event) => {
  report(event.reason)
})
\`\`\`

\`unhandledrejection\` 必须单独监听。Promise 里抛出的错误不会走 \`window.onerror\`，漏掉这条，「接口 500 之后 \`.then\` 里读空值」这类最高频的问题就永远收不到。

### 5.2 React 的 ErrorBoundary

\`\`\`jsx
class ErrorBoundary extends React.Component {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error, info) {
    report(error, { componentStack: info.componentStack })
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children
  }
}
\`\`\`

它只能捕获**渲染期间**的错误，事件回调和异步代码里的错误抓不到，所以必须和 window 层监听配合，不能互相替代。

### 5.3 Vue 的全局钩子

\`\`\`ts
const app = createApp(App)

app.config.errorHandler = (err, instance, info) => {
  report(err, { info, component: instance?.$options.name })
}
\`\`\`

\`info\` 会告诉你是渲染、生命周期还是 watch 回调里出的错，比单纯堆栈多一层上下文。Vue 2 对应 \`Vue.config.errorHandler\`。

## 六、上报内容怎么设计

一条能用的错误事件至少包含：\`message\` 与 \`name\`（聚合去重的基础）、\`stack\`（还原位置）、\`release\`（区分版本）、\`environment\`（production / staging / canary）、\`route\`（出问题的页面）、\`ua\`（定位机型和微信内置浏览器问题）、\`breadcrumbs\`（出错前的操作与请求序列）。

采样分两层：整体按比例采（比如 20%），但**新版本首次发布、错误量突增时临时调到 100%**。同时用 \`message + 堆栈首帧\` 生成指纹，同一会话同一指纹只报一次，能挡掉循环报错产生的绝大部分噪音。页面卸载时改用 \`navigator.sendBeacon\` 发送，\`fetch\` 在 \`visibilitychange\` 之后经常发不出去。

## 七、堆栈是怎么被还原的

\`\`\`mermaid
sequenceDiagram
    participant B as 浏览器
    participant S as 监控 SDK
    participant P as 错误平台
    B->>S: 抛出错误，stack 只含行号与列号
    S->>P: 上报 release 与压缩后坐标
    P->>P: 按 release 找到对应 .map
    P->>P: 解析 mappings 定位原始行列
    P-->>B: 展示 src/detail.vue 第 128 行第 17 列
\`\`\`

map 里有两部分关键数据：\`mappings\` 是 VLQ 编码的位置映射表，记录「生成文件第几行第几列」对应「源文件第几行第几列」；\`sources\` 和 \`sourcesContent\` 提供源文件路径与内容。平台查到报错坐标后查表，就能换成源文件位置，再从 \`sourcesContent\` 取那一行做展示。这也解释了为什么版本必须严格对应：map 记录的是**那一次构建**的位置，代码改一行，后面所有映射都会错位。

## 八、与版本号、灰度联动

release 用 git 提交号最省事，也最容易和产物对上：

\`\`\`js
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(process.env.APP_VERSION || 'dev'),
  },
})
\`\`\`

\`\`\`ts
Sentry.init({
  dsn: 'https://examplePublicKey@o0.ingest.sentry.io/0',
  release: __APP_VERSION__,
  environment: import.meta.env.MODE,
})
\`\`\`

灰度期间再加一个 \`gray\` 标签，值为 \`canary\` 或 \`stable\`。否则新版本 5% 流量里的报错会被 95% 的旧版本数据稀释，错误率曲线看着完全正常，等全量了才发现问题。这个标签可以直接从分流用的 Cookie 读，不需要后端下发。

## 九、常见坑

**堆栈全是 \`1:xxxxx\`**：map 没上传、\`--url-prefix\` 不匹配，或者上传的 map 与线上 JS 不是同一次构建。第三种最隐蔽，通常发生在构建机复用了上次的 \`dist\` 缓存。

**只看到 \`Script error.\`**：跨域脚本的错误被浏览器屏蔽了。需要在 \`<script>\` 上加 \`crossorigin\`，同时 CDN 返回 \`Access-Control-Allow-Origin\`，少任何一边拿到的都是这句没有信息量的提示。

**release 对不上**：发版后平台里堆着十几个 release，报错却挂在旧的那个上，原因是用户还在用旧 HTML 加载上一版 JS。保留最近若干版本的 map，不要发一版删一版。

**上报风暴**：组件在 \`render\` 里抛错，每次重渲染都上报一次，几分钟几十万条。除了采样和去重，SDK 层要有硬限流，比如单页面每分钟最多 20 条。

**第三方脚本报错**：广告、统计、客服 SDK 的异常混进自己的错误率，把指标带偏。上报前按堆栈里的域名过滤，或在平台侧单独建过滤规则。

> [!NOTE]
> 排查顺序建议固定下来：先确认产物里没有 \`.map\`，再确认平台里对应 release 有 map，最后确认 \`--url-prefix\` 与线上路径一致。这三步能覆盖九成的「还原失败」。

> 相关阅读：[前端部署方案：服务器构建与产物下发](<前端部署方案：服务器构建与产物下发.md>)
`;export{n as default};
