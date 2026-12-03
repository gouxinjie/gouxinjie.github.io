# 浏览器兼容方案：Browserslist、Babel 与 polyfill

[[toc]]

> [!TIP]
> 兼容不是一个开关，而是一条链：**browserslist 定义目标 → 编译器降语法 → polyfill 补 API → PostCSS 补 CSS**。任何一环没对齐，都会出现「新语法直接报错」或「xxx is not a function」这类只在旧机器上复现的问题。

## 一、先分清三类问题

| 类型 | 例子 | 手段 |
| --- | --- | --- |
| 语法 | 可选链、`??`、class 字段、async/await | Babel 或 esbuild 转译 |
| API | `Promise.allSettled`、`Array.prototype.at` | core-js 之类的 polyfill |
| CSS | `gap`、`:has()`、嵌套、`oklch()` | PostCSS 插件或 Lightning CSS |

三者由不同工具负责，混在一起谈就会得出「我配了 Babel 为什么还报错」的结论。语法转换只改写法，不会凭空造出运行时缺失的函数。

## 二、browserslist：唯一的目标来源

browserslist 本身不编译任何东西，它只回答一个问题：这个项目要支持哪些浏览器版本。Babel、autoprefixer、postcss-preset-env 都从它读答案，所以它是整条链的源头。

### 1. 配置位置

放在 `package.json`，可以按环境分节：

```json
{
  "browserslist": {
    "production": ["> 0.5% in CN", "last 2 versions", "not dead"],
    "development": ["last 1 chrome version"]
  }
}
```

或独立文件 `.browserslistrc`：

```ini
> 0.5% in CN
last 2 versions
not dead
```

两种写法等价，团队内选一种。工具会从当前文件所在目录向上查找，直到找到配置或到达根目录。没有配置时使用默认值 `> 0.5%, last 2 versions, Firefox ESR, not dead`，这个默认值会随 caniuse 数据变化，**不要依赖它**。

### 2. 常用查询

| 查询 | 含义 |
| --- | --- |
| `> 1% in CN` | 中国市场使用率超过 1% |
| `last 2 versions` | 每个浏览器最近两个版本 |
| `not dead` | 排除官方已停止维护的版本 |
| `ios_saf >= 15` | 指定 iOS Safari 最低版本 |

`not dead` 很关键：没有它，`last 2 versions` 会把早已无人使用的版本拉进来，无端扩大兼容范围。

### 3. 校验与更新

```bash
# 打印当前配置命中的浏览器列表
npx browserslist

# 更新 caniuse 数据，否则新版本浏览器不会被识别
npx update-browserslist-db@latest
```

结果不符合预期时先跑 `npx browserslist` 看实际命中，比在配置里猜快。数据不更新会出现「写了 `last 2 versions`，列表里却没有最新 Chrome」的现象。

> [!NOTE]
> browserslist 支持 `BROWSERSLIST_ENV` 切换分节。开发环境可以放宽范围让构建更快，但**测试必须用生产环境的配置跑一遍**。

## 三、`@babel/preset-env` 与 polyfill 注入

preset-env 的价值在于：你只描述目标，它自己决定装哪些插件。不写 `targets` 时它会读 browserslist，目标因此只维护一份。

```js
// babel.config.js
module.exports = {
  presets: [
    ['@babel/preset-env', { useBuiltIns: 'usage', corejs: { version: '3.37' } }]
  ]
}
```

### 1. `useBuiltIns` 的三个取值

| 取值 | 行为 | 适用 |
| --- | --- | --- |
| `false` | 只转语法，不注入 polyfill | 自己控制引入 |
| `'entry'` | 把入口的 `import 'core-js/stable'` 替换为按目标筛选的细粒度引入 | 需要可预测的整包 |
| `'usage'` | 逐文件扫描 API 使用，缺什么补什么 | 应用项目主流选择 |

`usage` 注入量最小，代价是只能看到静态可分析的用法：`obj[key].includes(x)`、把方法名当字符串传参、`eval` 里的调用都可能漏，这类代码要手动补。

`corejs` 的版本号必须和实际安装的 core-js 对齐。写 `3.37` 却装了 `3.30`，Babel 会警告，注入的模块路径也可能不存在。core-js 2 与 3 的路径完全不同，不能混用。

> [!WARNING]
> `usage` 只扫你交给 Babel 的文件，`node_modules` 默认被排除，第三方库内部用到的新 API 不会被补。库的兼容性由库作者负责，应用侧只能靠构建时统一转译或换库解决。

## 四、`@babel/plugin-transform-runtime`

Babel 的转换需要辅助函数，比如 `_classCallCheck`、`_asyncToGenerator`、`_objectSpread`。默认行为是**每个文件各内联一份**，几十个模块下来就是可观的重复体积。

```js
// babel.config.js
module.exports = {
  plugins: [['@babel/plugin-transform-runtime', { helpers: true, regenerator: true }]]
}
```

`helpers: true` 把辅助函数改成从 `@babel/runtime` 引入，一份全局复用。

`corejs: 3` 是另一个用途：把 `Promise`、`Array.from` 这类 API 换成 `@babel/runtime-corejs3` 里的沙箱版本，**不污染全局**。这是组件库、SDK 的标准做法——你不能替宿主页面改写 `window.Promise`。代价是需要额外安装 `@babel/runtime-corejs3`，且注入的 polyfill 无法与其他库共享，体积比全局方案更大，业务应用没必要用它。

> [!WARNING]
> `useBuiltIns: 'usage'` 与 `transform-runtime` 的 `corejs` 同时开会重复注入，Babel 会给出冲突警告。规则很简单：**应用用 `useBuiltIns: 'usage'`，库用 `transform-runtime` + `corejs: 3`**。

## 五、Vite 侧：`build.target` 与 plugin-legacy

Vite 用 esbuild 做转译，它**只降语法，不补 API**。`build.target: 'es2015'` 不会让 `Promise.allSettled` 在老浏览器上出现。

```ts
// vite.config.ts
import { defineConfig } from 'vite'

export default defineConfig({
  build: { target: ['es2015', 'chrome64', 'safari12'] }
})
```

Vite 5 的默认 target 是 `'modules'`，Vite 6 改成了 `'baseline-widely-available'`，两者都假设目标是支持 ESM 的浏览器。target 写太低还会撞上 esbuild 的能力边界，比如把 async generator 降到 ES5 会直接报不支持，这类语法只能交给 Babel。

需要覆盖不支持 ESM 的浏览器时用官方插件：

```ts
import { defineConfig } from 'vite'
import legacy from '@vitejs/plugin-legacy'

export default defineConfig({
  plugins: [legacy({ targets: ['defaults', 'not IE 11'], modernPolyfills: true })]
})
```

它的做法是把构建跑两遍：一份现代产物走 `<script type="module">`，一份由 `@babel/preset-env` 转译、由 SystemJS 加载的 legacy 产物走 `<script nomodule>`。支持 ESM 的浏览器会忽略 `nomodule` 脚本，不会下载 legacy 包。

`modernPolyfills` 决定是否给现代产物也单独生成 API polyfill 包。现代浏览器之间同样有差异，某个 API 在 Safari 上可能晚于 Chrome 支持，这时就需要它。

代价很直接：构建时间接近翻倍、产物多出一整套、HTML 里多出预加载标签。只在确实有旧浏览器用户时才开。

> [!WARNING]
> 插件默认不处理 Safari 10.1 的 `nomodule` bug（该版本会同时执行两套脚本），需要显式设置 `safari10: true`。但为这个版本付出的体积代价很大，先确认用户占比。

## 六、CSS 侧：PostCSS 与 autoprefixer

JS 归 Babel，CSS 归 PostCSS，两者共享同一份 browserslist。

```js
// postcss.config.js
module.exports = { plugins: { autoprefixer: {} } }
```

autoprefixer 读取 browserslist 决定加不加 `-webkit-`、`-moz-` 前缀，但它**只加前缀，不做语法降级**：flex 布局下的 `gap`、`:has()`、嵌套写法它都处理不了，那些要交给 `postcss-preset-env`。Vite 内置 PostCSS，装好依赖、放好配置文件就会自动加载。

想一步到位可以换 Lightning CSS（`css.transformer: 'lightningcss'` + `build.cssTarget`），它按 targets 同时处理前缀、降级与压缩，但对部分 PostCSS 插件生态不兼容。已有成熟插件链的项目不要轻易换。

## 七、polyfill 的代价与按需兼容

兼容从来不是免费的：

- **体积**：core-js 按需注入后仍可能带来十几到几十 KB 的 gzip 增量，取决于用到的 API 数量，按项目实测为准；
- **运行时开销**：class 转 function、generator 转状态机、helper 包装，都会让旧浏览器上的执行变慢；
- **构建成本**：双产物让构建时间和产物体积都接近翻倍。

正确的顺序是**先拿数据，再定范围**：看自家埋点里的 UA 分布、看业务是否面向特定行业客户，而不是凭感觉写 `> 0.1%`。为千分之一的用户让百分之九十九的用户多下载几十 KB，通常不划算。

## 八、几个高频坑

**第三方库没编译。** 库直接发布带 `?.`、class 字段的代码，而 `babel-loader` 的 `exclude: /node_modules/` 把它挡在门外，老浏览器语法错误白屏。解决办法是把该包加进 `include` 白名单，和 `src` 一起交给 loader。用 pnpm 时路径里是 `.pnpm` 和符号链接，直接匹配 `node_modules/some-lib` 可能失效，`include` 写成函数按 `filepath.includes()` 判断更稳。

**core-js 重复引入。** 多个依赖各自锁了不同版本的 core-js，产物里出现多份实现。用 `npm ls core-js` 检查，靠 `overrides`（npm）或 `resolutions`（yarn）收敛版本；同时确认没有既开 `useBuiltIns: 'usage'` 又手动 `import 'core-js'`。

**browserslist 与 `build.target` 脱节。** Vite 的语法降级只看 `build.target`，browserslist 只影响 autoprefixer 和 plugin-legacy。改了 `.browserslistrc` 却不动 `build.target`，JS 语法根本不会降，这是迁移到 Vite 后最常见的兼容事故。

**按 UA 分流导致缓存分裂。** 服务端根据 User-Agent 返回不同的 HTML 或不同的 polyfill 包，同一个 URL 对不同用户内容不同，CDN 会把其中一份缓存住发给所有人。要么用 `module` / `nomodule` 让浏览器自己选，要么加 `Vary: User-Agent` 并接受命中率下降。

> [!TIP]
> 排查时先看报错是 `SyntaxError`（语法没转）还是 `TypeError: xxx is not a function`（API 没补），这两句话能把问题直接定位到链路上的不同环节。

> 相关阅读：[Vite 与 Webpack 构建原理对比](<../架构与原理/Vite 与 Webpack 构建原理对比.md>)
