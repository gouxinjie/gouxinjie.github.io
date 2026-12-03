const n=`# 代码分割与分包策略

[[toc]]

> [!TIP]
> 代码分割同时影响首屏字节数、缓存命中率和请求数量，三者互相拉扯。下面按「为什么分 → 怎么分 → 分多细 → 怎么验证」的顺序，把 webpack 5 与 Vite 的配置讲清楚。

## 一、为什么需要分包

未做处理的单页应用，构建产物通常是一个巨大的 \`app.js\`，问题会连锁出现：

\`\`\`mermaid
flowchart TD
    A["单 bundle 3.2MB"] --> B["首屏必须下载并解析全部代码"]
    B --> C["白屏时间被拉长"]
    A --> D["每次发版内容哈希全部变化"]
    D --> E["整包缓存失效, 用户重新下载 3.2MB"]
    A --> F["只能串行解析, 无法并行下载"]
\`\`\`

拆开之后，首屏只加载当前路由需要的代码；框架依赖几个月不变，可以单独吃一年强缓存；多个 chunk 还能并行请求与解析。换句话说，分包同时改善**首屏体积、缓存命中率、下载并行度**三件事。代价是 chunk 越多请求越多，每个 chunk 还要单独承担压缩与运行时开销，粒度需要拿捏。

## 二、路由级懒加载与组件级动态 import

最粗粒度也最有效的切法，是按路由切，因为页面之间天然没有强依赖。

\`\`\`js
// Vue Router
const routes = [
  { path: '/', component: () => import('../views/Home.vue') },
  { path: '/dashboard', component: () => import('../views/Dashboard.vue') },
];
\`\`\`

React 侧用 \`lazy\` 配合 \`Suspense\`，否则渲染时会直接抛错：

\`\`\`jsx
const Dashboard = lazy(() => import('../pages/Dashboard'));

<Suspense fallback={<PageSkeleton />}><Dashboard /></Suspense>
\`\`\`

\`import()\` 返回 Promise，打包器会把它变成一个独立 chunk，在运行时插入 \`<script>\` 加载。组件级再切一刀，只对「体积大、非首屏、交互后才出现」的依赖划算，典型是富文本编辑器、图表库、地图 SDK。判断标准是：**这个依赖是否超过 50KB 且首屏用不到**，把 3KB 的按钮做成异步只会多一次网络往返。

\`\`\`js
const RichEditor = defineAsyncComponent(() => import('../components/RichEditor.vue'));
\`\`\`

> [!WARNING]
> 不要用变量拼路径做动态导入，例如 \`import('./views/' + name + '.vue')\`。打包器无法静态分析，会把整个 \`views\` 目录打成一个上下文模块，首屏反而变大。要么写显式映射表，要么用 \`import.meta.glob\`。

## 三、webpack 5 的 splitChunks

\`splitChunks\` 默认只对异步 chunk 生效（\`chunks: 'async'\`），所以很多人配了却看不到入口包变小。核心参数：

- \`chunks\`：\`'async'\` | \`'initial'\` | \`'all'\`，想同时优化首屏和懒加载必须用 \`'all'\`。
- \`minSize\`：最小字节数，小于它的模块不会被单独拆出，默认 20000（压缩前）。
- \`maxSize\`：尝试把超过该值的 chunk 再切分，默认 0 表示不限制。
- \`cacheGroups\`：真正的拆分规则，\`test\` 匹配模块，\`name\` 决定输出名，\`priority\` 决定命中顺序。

\`\`\`js
// webpack.config.js
module.exports = {
  optimization: {
    runtimeChunk: 'single',
    splitChunks: {
      chunks: 'all',
      minSize: 20000,
      maxSize: 244000,
      cacheGroups: {
        framework: {
          test: /[\\\\/]node_modules[\\\\/](vue|vue-router|pinia|react|react-dom)[\\\\/]/,
          name: 'framework',
          priority: 40,
          reuseExistingChunk: true,
        },
        vendor: {
          test: /[\\\\/]node_modules[\\\\/]/,
          name: 'vendor',
          priority: 10,
          reuseExistingChunk: true,
        },
      },
    },
  },
};
\`\`\`

几个容易忽略的点：

1. \`test\` 里的分隔符要写 \`[\\\\/]\`，否则 Windows 下匹配不到。
2. \`framework\` 的 \`priority\` 必须高于 \`vendor\`，否则框架代码会先被 \`vendor\` 兜走。
3. \`runtimeChunk: 'single'\` 把运行时代码单独抽出，避免新增模块时 chunk id 映射变化，牵连所有业务 chunk 的 hash。

## 四、Vite 的 manualChunks

Vite 生产构建走 Rollup，配置在 \`build.rollupOptions.output.manualChunks\`。

### 1. 对象式

\`\`\`js
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          framework: ['vue', 'vue-router', 'pinia'],
          ui: ['element-plus'],
        },
      },
    },
  },
});
\`\`\`

键是 chunk 名，值是模块名数组，Rollup 会把这些包及其依赖一起打进对应 chunk。缺点是无法按目录或条件筛选，只能枚举包名。

### 2. 函数式

\`\`\`js
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (/[\\\\/]node_modules[\\\\/](vue|vue-router|pinia)[\\\\/]/.test(id)) {
            return 'framework';
          }
          return 'vendor';
        },
      },
    },
  },
});
\`\`\`

函数收到的是模块绝对路径，Windows 下可能是反斜杠，正则里同样要写 \`[\\\\/]\`。\`return undefined\` 表示交给 Rollup 默认策略，这很关键：**业务代码不要塞进固定名字的 chunk**，否则会失去按路由懒加载的能力。

> [!WARNING]
> 函数式 \`manualChunks\` 最大的坑：只要两个模块返回相同的 chunk 名，它们就会合并，哪怕一个来自首屏、一个来自懒加载页面。结果是懒加载失效，本该点击后才下载的代码被打进入口包。

## 五、modulepreload 与 prefetch 的边界

分包后浏览器要先发现依赖再请求，链路变长，需要用预加载指令抹平这段延迟。

- \`modulepreload\`：告诉浏览器「这个模块马上要用」，并行下载并提前解析。Vite 构建时会为入口 chunk 的静态依赖自动注入，一般不用手写。
- \`prefetch\`：空闲时低优先级下载，用于「下一个很可能访问」的资源，webpack 通过魔法注释开启：

\`\`\`js
const Editor = () => import(
  /* webpackChunkName: "editor", webpackPrefetch: true */ './Editor.vue'
);
\`\`\`

边界很清晰：入口依赖交给构建工具；用户下一步大概率进入的路由用 \`prefetch\`；当前页面立刻要用的异步组件用 \`modulepreload\` 或 \`webpackPreload\`，让它与父 chunk 并行；低概率访问的页面什么都不加。

> [!NOTE]
> \`prefetch\` 不是越多越好。弱网下预取 5 个路由，等于把首屏带宽分走一半。稳妥做法是只预取主要跳转目标，并用 \`requestIdleCallback\` 或 hover 事件触发。

## 六、分包粒度与 HTTP/2、强缓存

HTTP/2 多路复用让多请求的代价小了很多，但请求并没有免费：每个 chunk 都有头部、调度和解析开销。粒度参考：

- 首屏关键 chunk 控制在 3~5 个，gzip 后总体积尽量压在 200KB 以内。
- 单个 chunk 上限 244KB（压缩前）是个不错的经验值。
- 框架、UI 库这类几个月不升级的依赖单独成 chunk，配一年强缓存；业务代码按路由切，配短缓存 + 内容哈希。

缓存的关键在哈希策略，webpack 用 \`[contenthash]\`，Vite 默认就是内容哈希：

\`\`\`js
output: {
  filename: 'assets/[name].[contenthash:8].js',
  chunkFilename: 'assets/[name].[contenthash:8].js',
}
\`\`\`

如果 \`runtimeChunk\` 没抽出来，新增一个路由会让运行时里的 chunk id 映射变化，进而导致所有 chunk 的 contenthash 变化，一年强缓存直接作废。反过来，业务代码和框架混在同一个 chunk 里时，改一句文案就会让整个大 chunk 失效，缓存收益归零。升级 Vue 导致 framework chunk 的 hash 变化则是正常现象，不必为了「保住缓存」而锁死依赖版本。

## 七、用分析工具定位问题

不要凭感觉分包，先看产物构成。Vite 侧装 \`rollup-plugin-visualizer\`：

\`\`\`bash
npm i -D rollup-plugin-visualizer
\`\`\`

\`\`\`js
import { visualizer } from 'rollup-plugin-visualizer';

export default defineConfig({
  plugins: [visualizer({ filename: 'stats.html', gzipSize: true })],
});
\`\`\`

执行 \`npm run build\` 后打开 \`stats.html\`，能看到每个 chunk 的模块树与 gzip 体积。webpack 侧：

\`\`\`bash
npx webpack --profile --json > stats.json
npx webpack-bundle-analyzer stats.json
\`\`\`

看报告时重点确认三件事：同一第三方库是否被重复打进多个 chunk；入口 chunk 里是否混进了懒加载页面；有没有体积巨大却只在弹窗里用一次的库。

## 八、常见坑

### 1. 循环依赖导致 chunk 合并

\`a.js\` 依赖 \`b.js\`，\`b.js\` 又依赖 \`a.js\`，打包器无法把它们分到不同 chunk，只能合并。表现是「明明做了懒加载，体积却没降」。先用工具扫一遍循环依赖，比反复调分包配置有效。

### 2. chunk 过多造成请求风暴

把 \`minSize\` 调到 1KB 以下会切出上百个 chunk。HTTP/2 虽然能复用连接，但同源并发流有上限，每个 chunk 还要单独压缩与解析。经验值是首屏不超过 5 个，异步 chunk 不超过 30 个。

### 3. vendor 拆分不当反而变大

把 vendor 拆成 \`react-vendor\`、\`chart-vendor\` 看似合理，但如果某个库同时被首屏和懒加载页面引用，拆出的 chunk 会被首屏同步加载，等于把懒加载代码提前下载。判断方法是在分析报告里看它是否出现在入口依赖链上。

### 4. JS 拆了 CSS 没拆

同理，JS 拆了而 CSS 还是一个巨大的 \`style.css\`，首屏照样要下载全量样式。Vite 默认按 chunk 拆分 CSS，webpack 需要 \`mini-css-extract-plugin\` 并确认 \`splitChunks\` 对样式模块同样生效。

> 相关阅读：[构建时Hash与ContentHash的差异详解](<../架构与原理/构建时Hash与ContentHash的差异详解.md>) · [import动态导入使用与高级应用](<../架构与原理/import动态导入使用与高级应用.md>)
`;export{n as default};
