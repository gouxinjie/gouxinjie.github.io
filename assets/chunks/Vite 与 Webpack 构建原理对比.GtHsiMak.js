const n=`# Vite 与 Webpack 构建原理对比

[[toc]]

> [!TIP]
> 两者的差异不在于「谁更快」，而在于**开发态做不做打包**：Vite 把打包推迟到生产构建，开发时让浏览器按原生 ESM 自己去取模块；Webpack 从诞生起就是「先把依赖图打成 bundle」的思路。

## 一、两条链路的全貌

开发态的第一处分岔：

\`\`\`mermaid
flowchart TD
    subgraph ViteDev["Vite：no-bundle"]
        A1["请求 index.html"] --> A2["注入 /@vite/client 客户端脚本"]
        A2 --> A3["浏览器按 import 逐个请求模块"]
        A3 --> A4["中间件按需编译单个文件"]
        A4 -.->|"循环直到依赖加载完"| A3
    end

    subgraph WebpackDev["Webpack：bundle"]
        B1["启动 webpack-dev-server"] --> B2["从 entry 递归解析完整依赖图"]
        B2 --> B3["loader 链转换后打成 chunk"]
        B3 --> B4["写入内存文件系统 memfs"]
        B4 --> B5["浏览器执行 bundle.js"]
    end
\`\`\`

生产态两者都要打包，只是打包器不同：

\`\`\`mermaid
flowchart LR
    C1["vite build"] --> C2["Rollup 打包"]
    D1["webpack --mode production"] --> D2["Webpack 打包"]
    C2 --> C3["tree shaking + manualChunks"]
    D2 --> D3["usedExports + splitChunks"]
    C3 --> C4["dist/assets/[hash].js"]
    D3 --> C4
\`\`\`

一句话概括：Vite 开发态是「服务器与浏览器协作的按需编译」，Webpack 开发态是「完整打包流程 + 内存产物」。

## 二、开发态：no-bundle 与 bundle 的分歧

### 1. Vite 的按需编译

Vite 启动时只做三件事：起一个 HTTP 服务、扫描入口发现依赖并预构建、注入 HMR 客户端，**不打包也不编译业务代码**。扫描只解析 \`import\` 语句用于收集依赖，业务文件要等浏览器请求时才进入编译管线：请求 \`/src/main.ts\` 时，Dev Server 才把这个文件交给 esbuild 去掉类型、处理 JSX，并把 \`import vue from 'vue'\` 改写成指向预构建产物的绝对路径。浏览器拿到合法的 ESM，再发起下一轮请求。

由此得到两个结果：启动时间与项目体积基本脱钩，只和依赖数量有关；刷新页面时只有当前路由用到的模块被编译，其余代码根本没进过编译器。

### 2. Webpack 的全量打包

Webpack 启动时必须从 entry 出发走完整个依赖图：每个模块过 loader 链、用 acorn 解析成 AST、建立依赖关系、生成 chunk、写进 \`memfs\`（webpack 5 默认；webpack 4 时代是 memory-fs）。\`webpack-dev-server\` 本质是 \`webpack-dev-middleware\` 加一层 WebSocket，产物不出磁盘，直接从内存读出响应。

> [!NOTE]
> Webpack 的冷启动时间大致与「模块数量 × 单模块处理成本」成正比。几千模块的中后台项目 dev server 启动几十秒是常态，这是模型决定的，换台更快的机器收益有限。

### 3. 真实取舍

no-bundle 不是银弹。Vite 开发态下文件被访问才编译，**首次进入某个路由可能卡一下**，尤其是引入巨型组件或大 JSON 的页面。这种卡顿生产环境不存在，但会干扰开发体验。反过来，Webpack 把成本一次性付在启动时，之后切路由很快，代价是改一行代码后的重新编译时间随项目规模线性增长。

## 三、依赖预构建：解决两个要命的问题

Vite 把 \`node_modules\` 里的依赖单独拎出来，用 esbuild 预先打成 ESM 包，放在 \`node_modules/.vite/deps\`。

### 1. 把 CommonJS / UMD 转成 ESM

浏览器只认 ESM，而 npm 上大量包仍是 CommonJS。写 \`import { debounce } from 'lodash-es'\` 没问题，写 \`import _ from 'lodash'\` 浏览器就无法执行 \`module.exports\`。esbuild 会把 CJS 包包装成带默认导出的 ESM，并处理 \`__esModule\` 标记的互操作。

### 2. 消除请求瀑布

一个有上百个内部文件的包（如 \`lodash-es\` 的方法级产物），若不预构建，浏览器要发上百次请求，每个请求都带 HTTP 开销，开发态会明显变慢。预构建把这些内部模块合成一个文件，请求数降到个位数。

\`\`\`ts
// vite.config.ts  (Vite 5 / 6)
import { defineConfig } from 'vite'

export default defineConfig({
  optimizeDeps: {
    // 动态 import 或字符串拼接的依赖扫描不到，需要显式声明
    include: ['echarts', 'monaco-editor/esm/vs/editor/editor.api'],
    // monorepo 中已产出 ESM 的本地包不必预构建
    exclude: ['@company/ui']
  }
})
\`\`\`

\`\`\`bash
# 依赖更新后行为诡异，先强制重建
npx vite --force
\`\`\`

缓存命中依据是 lockfile、\`vite.config\` 相关字段以及被 patch 过的依赖。

> [!WARNING]
> 开发态预构建用 esbuild，生产构建用 Rollup，**同一个依赖在两边可能表现不同**。若某个包 dev 正常、build 报错，先怀疑两套解析与互操作逻辑不一致，而不是业务代码。

## 四、HMR 机制的差异

### 1. Vite：模块级替换

Vite 维护一张模块图，记录谁 import 了谁。文件变更后，沿 \`importers\` 向上找到最近的「接受者」边界（调用过 \`import.meta.hot.accept()\` 的模块），通过 WebSocket 只推送需要更新的模块路径；浏览器用带时间戳的参数动态 \`import()\` 新模块并替换导出，找不到接受者时退化为整页刷新。

Vue、React 插件分别在自己的组件层面注册了 accept，所以改模板只换组件，状态不丢。

\`\`\`mermaid
sequenceDiagram
    participant S as 开发服务器
    participant C as 浏览器客户端
    S->>S: 文件变更，沿 importers 查找 HMR 边界
    S->>C: WebSocket 推送 update 与模块路径
    C->>S: GET /src/Foo.vue?t=1733
    S-->>C: 返回新模块代码
    C->>C: 执行 accept 回调替换模块
\`\`\`

### 2. Webpack：重新编译 + 推送 chunk

Webpack 的 HMR 依赖注入 bundle 的 runtime。文件变更后重新编译受影响模块，生成 \`hot-update.json\` 清单和若干 \`hot-update.js\` 补丁 chunk，runtime 通过 JSONP 拉取补丁，再沿模块 parents 向上冒泡找到 \`module.hot.accept\` 执行回调，否则 \`module.hot.invalidate()\` 直至整页刷新。

关键区别是：Webpack 必须重走一遍打包流程，只是范围限定在受影响模块；Vite 连「打包」这一步都没有。项目越大差距越明显。

> [!WARNING]
> Vite 的 HMR 只替换 ESM 模块导出。若模块顶层做了不可逆的事（注册全局事件、往 \`window\` 挂东西、创建定时器），热替换后副作用会重复执行，这类逻辑要放进 \`import.meta.hot.dispose()\` 清理。

## 五、生产构建链路：Rollup 与 Webpack

### 1. tree shaking 的实现路径

Rollup 从设计之初只处理 ESM，能在**模块粒度**判断哪些导出未被使用，配合作用域提升（scope hoisting）把多个模块合并进同一作用域，减少运行时跨模块访问开销。

Webpack 是三步走：\`usedExports\` 标记被用到的导出、\`sideEffects\` 标记可安全跳过的模块、terser 在压缩阶段删死代码。少任何一步效果都会打折，常见的「配了没生效」多半是 babel 提前把 ESM 转成了 CommonJS，或 \`sideEffects\` 漏写。

### 2. chunk 策略能力

Webpack 的 \`splitChunks\` 成熟度更高，\`chunks: 'all'\` 配合 \`cacheGroups\` 能精细控制 vendor 拆分、公共模块复用、按入口切分，还有 \`runtimeChunk\` 单独抽 runtime 以稳定长缓存。Vite 侧对应 Rollup 的 \`manualChunks\`，写法接近手写函数：

\`\`\`ts
// vite.config.ts
export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('echarts')) return 'vendor-echarts'
            if (id.includes('element-plus')) return 'vendor-element'
            return 'vendor'
          }
        }
      }
    }
  }
})
\`\`\`

### 3. 产物形态

| 维度 | Vite（Rollup） | Webpack 5 |
| --- | --- | --- |
| 模块格式 | 只处理 ESM，CJS 需插件 | ESM / CJS / AMD 都能吃 |
| 代码分割 | 动态 import + \`manualChunks\` | 动态 import + \`splitChunks\` |
| CSS | 内置，自动拆分并加 hash | 需 \`mini-css-extract-plugin\` |
| 静态资源 | 内置 \`assetsInlineLimit\` 规则 | 需配置 \`asset modules\` |

## 六、配置心智的对比

写配置时最直观的差别：Webpack 在描述一条流水线，Vite 在描述几个开关。

| 关注点 | Webpack 5 | Vite 5 / 6 |
| --- | --- | --- |
| 入口 | \`entry\` 支持对象、函数 | \`index.html\` 即入口 |
| 转译 TS | \`ts-loader\` / \`babel-loader\` | 内置 esbuild，零配置 |
| 处理 CSS | \`css-loader\` + \`style-loader\` | 直接 import，自动处理 |
| 静态资源 | \`asset/resource\`、\`asset/inline\` | \`import url from './a.png'\` |
| 环境变量 | \`DefinePlugin\` | \`import.meta.env\` + \`.env\` |
| 代理 | \`devServer.proxy\` | \`server.proxy\`，同一套 http-proxy |

差别在于：Webpack 要求你理解 loader 执行顺序（从右到左、从下到上）与 plugin 钩子时机；Vite 把常见场景都内置了，但要做非常规操作时得回到 Rollup 插件模型写 \`transform\`，反而比 loader 链更难调。

## 七、插件 API 与生态

Vite 插件容器直接兼容 Rollup 插件接口（\`resolveId\`、\`load\`、\`transform\`、\`renderChunk\`），并扩展了 \`config\`、\`configureServer\`、\`transformIndexHtml\`、\`handleHotUpdate\` 等专属钩子。Webpack 插件基于 Tapable 事件流，在 \`compiler.hooks.emit\`、\`compilation.hooks.processAssets\` 上挂回调，操作 compilation 对象。两套模型几乎没有可比性。

生态现状：**unplugin 系列**（\`unplugin-auto-import\`、\`unplugin-vue-components\`）用一套代码同时产出两个构建工具的插件，是跨工具写插件的推荐姿势。反过来，把已有 Webpack 插件迁到 Vite 没有通用方案，涉及 loader 链和 compilation 深度操作的插件基本无法迁移，选型时不要指望平滑过渡。

## 八、场景选型与常见坑

| 场景 | 建议 | 原因 |
| --- | --- | --- |
| 新起的 Vue / React 项目 | Vite | 冷启动与 HMR 优势明显，生态够用 |
| 存量大型中后台 | 先评估迁移成本，或换 Rspack | loader / plugin 依赖深，迁移不是改配置 |
| 需要 Module Federation | Webpack 5 / Rspack | Vite 的 MF 方案成熟度仍有差距 |
| 组件库打包 | Rollup 或 tsup | Vite library mode 底层也是 Rollup，多格式更绕 |
| 仍需支持 IE11 | Webpack + Babel 全链路 | Vite 与 plugin-legacy 已不官方支持 IE11，产物还会翻倍 |

老浏览器场景的降级细节（\`@vitejs/plugin-legacy\` 的双产物、\`nomodule\` 行为与体积代价）在 [浏览器兼容方案：Browserslist、Babel 与 polyfill](<../工程化/浏览器兼容方案：Browserslist、Babel 与 polyfill.md>) 里展开，这里不再重复。

### 踩过的坑

**dev 正常、build 报错**：八成是 CJS 依赖的默认导出互操作问题。esbuild 预构建会做 interop，Rollup 走 \`@rollup/plugin-commonjs\`，对 \`module.exports = fn\` 的处理不完全一致。优先看该依赖是否有 ESM 入口，用 \`resolve.alias\` 指过去。

**开发时页面莫名刷新**：首次访问懒加载路由时 Vite 发现新依赖，会提示 new dependencies optimized 并 reload。提前写进 \`optimizeDeps.include\` 即可避免。

**monorepo 本地包不走预构建**：workspace 包若源码是 TS 且没声明 \`exports\`，Vite 会按源码处理，需要 \`optimizeDeps.exclude\` 加上它，同时确认包本身能被转译。

**Webpack 大项目冷启动太慢**：\`experiments.lazyCompilation\` 可让 dev server 只编译被访问到的 entry，思路与 Vite 的按需编译类似，只对多入口项目收益明显。

> [!TIP]
> 判断一个项目适不适合 Vite，看两点就够：依赖里 CommonJS 包的比例，以及是否深度定制了 Webpack 构建逻辑。前者影响 dev 稳定性，后者决定迁移成本。

> 相关阅读：[Tree Shaking 与 sideEffects 配置](<Tree Shaking 与 sideEffects 配置.md>) · [代码分割与分包策略](<../性能优化/代码分割与分包策略.md>) · [构建时Hash与ContentHash的差异详解](<构建时Hash与ContentHash的差异详解.md>)
`;export{n as default};
