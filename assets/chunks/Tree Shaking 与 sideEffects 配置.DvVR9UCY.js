const n=`# Tree Shaking 与 sideEffects 配置

[[toc]]

> [!TIP]
> tree shaking 不是某个配置项，而是「**静态分析 + 副作用声明 + 压缩器删代码**」三件事的合力。任何一环断了，构建都能成功，产物却悄悄变大。

## 一、前提：ESM 的静态结构

tree shaking 能做，根本原因是 ESM 的导入导出在语法层面就是静态的：\`import\` / \`export\` 只能在模块顶层、路径必须是字符串字面量、导入的绑定名不可被重新赋值。构建工具**不用执行代码**就能画出依赖图，判断某个导出是否被引用。

CommonJS 做不到：

\`\`\`js
// 路径是运行期才确定的，构建工具无从静态推断
const name = process.env.NODE_ENV === 'production' ? './a' : './b'
const mod = require(name)
exports[key] = value
\`\`\`

\`require\` 可以出现在任意分支、可以拼接路径、\`exports\` 可以被随意改写，打包器只能做「字面量 \`require\` 的有限推断」，无法保证「没人用这个导出」。webpack 对 CJS 模块基本放弃 tree shaking，Rollup 也必须先用 \`@rollup/plugin-commonjs\` 包一层，转完仍是函数调用，摇不动。

\`\`\`mermaid
flowchart TD
    A["源码模块"] --> B{"模块格式"}
    B -->|"ESM"| C["解析期建立依赖图，标记 used exports"]
    B -->|"CommonJS"| D["运行期才能确定加载关系，放弃分析"]
    C --> E["按 sideEffects 判定能否整块跳过"]
    E --> F["压缩器删除未使用代码"]
    D --> G["原样打进产物"]
\`\`\`

## 二、import 与副作用的关系

常见误解是：\`import { a } from './m'\` 只用了 \`a\`，那 \`m\` 里其余代码都会被删。事实是**导入模块就意味着执行模块体**，顶层赋值、函数调用、DOM 操作都会运行，因为它们可能有副作用。能删的只有「未被使用的导出声明」，以及「被 \`/*#__PURE__*/\` 标注且结果未被使用的调用」。

\`\`\`js
// utils.js
export function used() { return 1 }
export function unused() { return 2 }

// 顶层副作用：构建工具默认不敢删
window.__APP_VERSION__ = '1.0.0'
\`\`\`

下面这些导入都没有使用导入值，但删掉页面就坏：

\`\`\`js
import './index.css'
import './polyfills'
import { setupRouter } from './router' // 内部自己注册了守卫
\`\`\`

tree shaking 会不会误伤它们，完全取决于副作用声明。

## 三、sideEffects 字段的语义

\`package.json\` 里的 \`sideEffects\` 是打包器判断「模块能否被安全跳过」的主要依据：Rollup 侧最终体现为 \`moduleSideEffects\`，webpack 还允许在 \`module.rules\` 里逐包覆盖。

\`false\` 表示包内所有模块在被导入但导出未使用时都可整块删除，适合纯函数工具库。数组则是白名单，元素是相对包根目录的 glob：

\`\`\`json
{
  "sideEffects": ["*.css", "**/*.css", "./src/polyfills.js", "./esm/index.js"]
}
\`\`\`

**只有匹配到的文件被保留，其余一律视为无副作用。** 注意 \`*.css\` 只匹配包根目录下的 CSS，嵌套目录要写 \`**/*.css\`，这是最常见的漏写。

漏标的后果很难排查：\`esm/index.js\` 里 \`import './style/index.css'\`，而 \`package.json\` 写了 \`"sideEffects": false\`，业务方 \`import { Button } from 'my-ui'\` 后 Button 正常渲染、样式全丢，构建和控制台都不报错。

> [!WARNING]
> 反过来同样危险：业务项目在自己的 \`package.json\` 里写 \`"sideEffects": false\`，组件里的 \`import './xx.css'\` 会被一起裁掉。业务项目不需要这个字段，除非你维护了一份精确白名单。

读取这个字段的工具各有各的实现：webpack 5 在 \`optimization.sideEffects: true\`（production 默认）时读取依赖包的字段；Rollup 核心不读 \`package.json\`，由 \`@rollup/plugin-node-resolve\` 读后转成 \`moduleSideEffects\`；Vite 在 \`vite:resolve\` 里读取，效果等同；esbuild 在 \`bundle\` 模式下也支持。

## 四、\`/*#__PURE__*/\` 与保留 ESM

### 1. PURE 注释

\`\`\`js
export const Context = /*#__PURE__*/ createContext(null) // 返回值没人用就整条删掉
export const Store = createStore({})                     // 未标注，压缩器不敢删
\`\`\`

它告诉 terser / esbuild：这个调用没有副作用，返回值未使用时可以连调用一起删。常见于类的静态初始化、装饰器编译产物（\`tslib.__decorate\`）、\`styled-components\` 的模板调用、手写工厂函数。

> [!WARNING]
> 标注必须诚实。给有副作用的调用加上 PURE，压缩器会真的删掉它，表现为「某个全局注册在 production 里消失，dev 下却正常」。

### 2. babel 必须保留 ESM

最容易踩的坑：\`@babel/preset-env\` 的 \`modules\` 在部分场景会被解析成 CommonJS，历史项目里也常显式挂上 \`@babel/plugin-transform-modules-commonjs\`。代码在进入打包器之前就变成了 \`require\` / \`exports\`，tree shaking 直接失效，并且**不报任何错**。

\`\`\`js
// babel.config.js
module.exports = {
  presets: [['@babel/preset-env', { modules: false }]]
}
\`\`\`

Jest 只吃 CJS 时，用 \`env.test\` 单独覆盖，不要为了测试牺牲生产构建。

## 五、\`module\` 与 \`exports\`：让打包器拿到 ESM

库同时发布 CJS 与 ESM 时，\`main\` 指向 CJS，打包器读到的就是摇不动的版本。

\`\`\`json
{
  "main": "./dist/index.cjs",
  "module": "./dist/index.mjs",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.mjs",
      "require": "./dist/index.cjs"
    },
    "./package.json": "./package.json"
  }
}
\`\`\`

要点：\`module\` 是非标准字段，但 webpack、Rollup、Vite 都认，优先级高于 \`main\`；一旦声明 \`exports\`，它优先于 \`main\` / \`module\`，并会**封锁未列出的深层路径**；条件顺序敏感，\`types\` 放最前、\`import\` 在 \`require\` 之前；补上 \`"./package.json"\`，否则部分工具链读不到元信息。

webpack 5 默认 \`resolve.mainFields: ['browser', 'module', 'main']\`，Vite 默认 \`['browser', 'module', 'jsnext:main', 'jsnext']\`。依赖只有 CJS 入口时，业务侧可以用 \`resolve.alias\` 指到它的 ESM 产物兜底。

## 六、Vite / Rollup 与 webpack 的差异

| 维度 | Vite（Rollup） | Webpack 5 |
| --- | --- | --- |
| 默认是否摇 | build 默认开启 | 仅 production 生效 |
| 触发条件 | ESM + \`moduleSideEffects\` | \`usedExports\` + \`sideEffects\` + terser |
| 依赖副作用 | 读依赖的 \`sideEffects\` 字段 | 同左，受 \`optimization.sideEffects\` 控制 |
| 自身源码 | 默认视为有副作用，按导出使用情况删 | 同理，需要 \`"sideEffects": false\` 才整块跳过 |
| 压缩器 | esbuild（默认）或 terser | terser |

webpack 侧的三个开关是联动的：\`optimization.usedExports\` 负责标记未使用的导出，\`optimization.sideEffects\` 允许跳过无副作用模块，\`minimize\` 交给 terser 真正删代码。少任何一个，产物都不会变小。

> [!NOTE]
> 在 development 模式下测 tree shaking 得到的结论一定是错的：\`usedExports\` 未生效、代码未压缩。所有对比实验都必须用生产构建。

## 七、怎么验证真的摇掉了

### 1. 特征字符串法

最土也最可靠：给待验证的导出塞一个独一无二的字符串，构建后搜产物。

\`\`\`js
// src/feature.js
export function heavy() { return 'MARKER_HEAVY_20261203' }
\`\`\`

\`\`\`bash
npx vite build && grep -r "MARKER_HEAVY_20261203" dist/
\`\`\`

搜不到就是删干净了。它比看体积数字可信，因为不受压缩率波动影响。

### 2. 看未压缩产物里的注释

webpack 在未压缩时会直接标出来：

\`\`\`js
/* unused harmony export unused */
function unused() { return 2 }

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   used: () => used
/* harmony export */ });
\`\`\`

看到 \`unused harmony export\` 说明「分析到了但没删」，问题多半在压缩阶段或副作用声明；连这个注释都没有，说明模块根本没被当作 ESM 处理。

### 3. 分析工具

\`\`\`js
// vite.config.js：rollup-plugin-visualizer
import { visualizer } from 'rollup-plugin-visualizer'

export default {
  plugins: [visualizer({ open: true, gzipSize: true })]
}
\`\`\`

webpack 侧用 \`webpack-bundle-analyzer\`，配合 \`devtool: 'source-map'\` 定位到具体模块。这里的 sourcemap 是给分析工具还原模块归属用的，不是给浏览器调试用的。

> [!TIP]
> 对比体积不要跨次构建比绝对值。同一个项目两次构建的差值才有意义，绝对值受压缩器版本、哈希长度影响。

## 八、库作者与业务项目的不同关注点

库作者要做的是「给打包器留出空间」：

- 提供 ESM 产物，并在 \`exports\` 的 \`import\` 条件里指向它；
- \`sideEffects\` 写成精确白名单，覆盖所有 CSS、polyfill、自注册模块；
- 避免 \`index.js\` 用 \`export * from './a'\` 串起几十个模块的 barrel 结构，那种结构必然导致「只用一个组件却拖进整个组件库」；
- 顶层不写副作用代码，需要注册的东西导出成显式函数；
- 给工厂调用加 \`/*#__PURE__*/\`；
- 不要把 polyfill 打进产物。

业务项目要做的是「别把空间堵死」：

- 不要随便给自己的 \`package.json\` 加 \`sideEffects: false\`；
- 依赖摇不动时先确认它是否发布了 ESM 入口，再用 alias 指过去；
- webpack 可用 \`module.rules[].sideEffects: false\` 对特定依赖强制声明，但要逐个验证；
- 用 lodash 时选 \`lodash-es\` 或按方法引入，\`import _ from 'lodash'\` 没有任何摇的空间。

> [!WARNING]
> 业务侧最常见的错误结论是「我配了 sideEffects 但没效果」。先确认三件事：构建是不是 production、babel 有没有把 ESM 转成 CJS、目标模块是不是在别处被 \`import './xxx'\` 直接引入过。

> 相关阅读：[代码分割与分包策略](<../性能优化/代码分割与分包策略.md>) · [发布 npm 包与私有源](<../工程化/发布 npm 包与私有源.md>)
`;export{n as default};
