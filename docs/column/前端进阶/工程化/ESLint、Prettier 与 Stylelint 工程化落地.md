# ESLint、Prettier 与 Stylelint 工程化落地

[[toc]]

规范落地的难点不在装包，而在让三套工具各管一段、互不覆盖，并在编辑器、Git 钩子、CI 三处给出一致结论。口径不统一时，团队很快会退回「保存后手动再改一次」。

## 一、先划清职责边界

```mermaid
flowchart LR
    A["源码 .ts / .vue / .scss"] --> B["ESLint<br/>错误与代码质量"]
    A --> C["Prettier<br/>换行 / 引号 / 缩进"]
    A --> D["Stylelint<br/>CSS 写法"]
    B --> E["保存自动修复"]
    C --> E
    D --> E
    E --> F["Git 钩子与 CI"]
```

分工可以一句话概括：ESLint 管潜在错误与框架用法，Prettier 管所有空白和符号，Stylelint 只管样式文件。配置里每条规则都该能回答「属于哪一栏」，回答不了的通常就是后面反复冲突的来源。

## 二、ESLint 9 的 flat config

从 ESLint 9 起 flat config（`eslint.config.*`）成为默认配置体系，`.eslintrc.*` 进入废弃状态，`.eslintignore` 在 flat 模式下完全失效。旧配置要临时沿用，只能显式设置 `ESLINT_USE_FLAT_CONFIG=false`，这条路在 ESLint 10 会被移除。另外 flat config 文件按 ESM 解析，`package.json` 没有 `"type": "module"` 时改名为 `eslint.config.mjs`。

### 1. 依赖

```bash
npm i -D eslint @eslint/js typescript-eslint eslint-plugin-vue
```

`typescript-eslint` 是 v8 起的统一包，替代过去分开安装的 parser 与 plugin。`@eslint/js` 虽然是 eslint 的依赖，但在 pnpm 或 monorepo 的严格依赖结构下不一定能直接 import，显式安装最省事。

### 2. 基础配置

```js
// eslint.config.js
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import pluginVue from "eslint-plugin-vue";
import prettier from "eslint-config-prettier/flat";

export default tseslint.config(
  { ignores: ["dist/**", "coverage/**", "public/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs["flat/recommended"],
  {
    files: ["**/*.vue"],
    languageOptions: {
      parserOptions: { parser: tseslint.parser, extraFileExtensions: [".vue"] }
    }
  },
  prettier
);
```

`tseslint.config()` 只是拍平嵌套数组的辅助函数。`...pluginVue.configs["flat/recommended"]` 是 v9.20 之后的写法，老的 `plugin:vue/recommended` 在 flat config 下不能直接用。

### 3. Vue + TS 的两个 parser

`vue-eslint-parser` 把 `.vue` 拆成 template 和 script，但它不懂 TypeScript。少了 `parser: tseslint.parser`，`<script setup lang="ts">` 里的类型注解会被当成语法错误：

```bash
Parsing error: Unexpected token :
```

反过来，把外层解析器整个换成 `tseslint.parser`，模板不再被解析，`vue/` 开头的规则静默失效。两者是嵌套关系，不是二选一。

### 4. 忽略只能写在独立对象里

flat config 的 `ignores` 有两种语义：

```js
// 全局忽略：对象里只有 ignores
{ ignores: ["dist/**"] }

// 局部过滤：只让这段配置不作用于匹配的文件
{ files: ["src/**/*.ts"], ignores: ["**/*.d.ts"], rules: { "no-empty": "off" } }
```

把 `ignores` 塞进带 `rules` 的对象，`dist` 仍会被其他配置块扫描。ESLint 9 升级后不会提示 `.eslintignore` 已失效，压缩产物被当成源码，报出成百上千条 `no-undef`。

## 三、Prettier 与 ESLint 的冲突治理

冲突的来源很具体：ESLint 早期承担了格式职责，`indent`、`quotes`、`semi` 的默认值和 Prettier 不一致，两边都开自动修复时，保存一次光标跳两次，diff 里出现「加了分号又删掉」的循环。

### 1. 分工加隔离

```bash
npm i -D prettier eslint-config-prettier
```

`eslint-config-prettier` 不做检查，只把与格式相关的规则置为 `off`，必须放在配置数组最后一项，否则后面的 `rules` 会把它们重新打开。Prettier 自己通过 `npx prettier --write .` 与 `npx prettier --check .` 单独执行，和 ESLint 互不干涉。

> [!WARNING]
> `eslint-config-prettier` 从 v10.1 起才提供 `/flat` 子路径。v9 及更早版本直接 `import prettier from "eslint-config-prettier"`，配置本身兼容 flat config，照抄 `/flat` 会报模块找不到。

### 2. 为什么不再把 Prettier 当规则跑

`eslint-plugin-prettier` 把 Prettier 包成一条 ESLint 规则，配合 `recommended` 能实现「一次 `eslint --fix` 全搞定」。它仍在维护、也没被标记废弃，但作为唯一方案有几个绕不开的问题：

1. 每次 lint 都要额外格式化一遍，大仓库里耗时接近翻倍。
2. 报错落在整行甚至整个文件上，定位不如 Prettier 自己的 diff 清晰。
3. 编辑器里 `source.fixAll.eslint` 与 `formatOnSave` 同时开启时，两条链路都写文件，偶发互相回写。
4. 规则级别只有 `error` 和 `warn`，无法区分格式与质量问题，CI 里不好分级。

更稳的组合是 ESLint 管质量、Prettier 管格式、`eslint-config-prettier` 只做隔离。真要一条「修复所有」的命令，让 `npm run lint` 内部串行调用两者，而不是塞进规则链。

### 3. Prettier 配置

```json
{
  "printWidth": 100,
  "singleQuote": false,
  "trailingComma": "all",
  "vueIndentScriptAndStyle": false,
  "endOfLine": "lf"
}
```

`endOfLine` 默认就是 `lf`，显式写出来是防止有人为「Windows 上 diff 干净」改成 `crlf`，结果 CI 的 Linux 环境判定整个文件被修改。`vueIndentScriptAndStyle: false` 让 script 与 style 不额外缩进，能显著减少首次格式化的 diff。

## 四、Stylelint 检查 css、scss 与 vue 内联样式

```bash
npm i -D stylelint stylelint-config-standard-scss stylelint-config-recommended-vue postcss-html
```

```js
// stylelint.config.mjs（package.json 已声明 "type": "module" 时可用 stylelint.config.js）
export default {
  extends: ["stylelint-config-standard-scss", "stylelint-config-recommended-vue/scss"],
  ignoreFiles: ["dist/**", "coverage/**", "node_modules/**"],
  rules: {
    "no-descending-specificity": null,
    "selector-class-pattern": null
  }
};
```

`stylelint-config-recommended-vue/scss` 给 `.vue` 注册 `postcss-html` 自定义语法，并关闭与 `:deep()`、`::v-deep`、`::slotted` 冲突的选择器规则。缺了它，Stylelint 会把 `<template>` 当成非法 CSS，直接抛 `CssSyntaxError: Unknown word (1:1)`。

两条被关掉的规则不是「不该有」，而是默认值不适合当前项目：`no-descending-specificity` 在按组件拆分的 scoped 样式里几乎必然误报；`selector-class-pattern` 默认要求 kebab-case，遇到 BEM 的 `block__element--modifier` 或工具类 `mt-4` 会全线告警。关掉时留一行注释写原因，比直接删掉更好追溯。检查用 `npx stylelint "src/**/*.{css,scss,vue}" --fix`，`<style scoped lang="scss">` 里的内容同样被检查，`v-bind()` 里的表达式属于 JS，不在范围内。

## 五、规则分级、编辑器与 CI

规则分级的目标不是越严越好，而是让每条告警都有人认领：

```js
{
  rules: {
    "vue/no-mutating-props": "error",      // 会导致运行时错误，直接拦截
    "no-dupe-keys": "error",
    "@typescript-eslint/no-explicit-any": "warn",  // 历史债务，先记录
    "no-console": ["warn", { allow: ["warn", "error"] }],
    "vue/multi-word-component-names": "off"       // 与项目约定冲突
  }
}
```

落地节奏：先只开 `recommended` 跑一次 `eslint --fix`，把纯格式的 diff 单独提交，不要和业务改动混在一个 MR；新规则先进 `warn` 观察一到两个迭代，确认没有大面积误报再升 `error`。

编辑器和 CI 都要能复现同一套结论。VS Code 的 `source.fixAll.*` 在 1.85 之后从 `true` 改成 `"explicit"`，继续写 `true` 会提示已弃用；`stylelint.validate` 不加 `vue`，SFC 里的样式不会触发修复。

```json
{
  "editor.formatOnSave": true,
  "editor.defaultFormatter": "esbenp.prettier-vscode",
  "editor.codeActionsOnSave": {
    "source.fixAll.eslint": "explicit",
    "source.fixAll.stylelint": "explicit"
  },
  "stylelint.validate": ["css", "scss", "vue"]
}
```

CI 里用 `--max-warnings=0` 把 `warn` 也变成失败，本地只是黄色波浪线，合入主干前必须清零：

```yaml
jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
        env:
          HUSKY: 0
      - run: npx eslint . --max-warnings=0
      - run: npx prettier --check .
      - run: npx stylelint "**/*.{css,scss,vue}"
```

`HUSKY: 0` 让 `npm ci` 触发的 `prepare` 跳过钩子安装。CI 容器里装 Git 钩子没有意义，镜像缺少 `.git` 时还会让 husky 报错。

> 相关阅读：[前端单元测试：Vitest 入门与实践](<前端单元测试：Vitest 入门与实践.md>)

## 六、几个真踩过的坑

### 1. 升级 ESLint 9 后忽略清单整体失效

老项目把忽略写在 `.eslintignore`，升级后被静默丢弃，新配置只写了 `dist`。`eslint .` 把 `src/legacy` 下几百个老文件全扫出来，CI 一晚上都是红的。做法是把 `.eslintignore` 的内容整体迁进全局 `ignores`，再逐条确认。

### 2. Prettier 没放最后

`tseslint.config(a, b, prettier, { rules: { semi: ["error", "always"] } })` 里，`prettier` 后面的 `rules` 会把 `semi` 重新打开，于是 Prettier 去分号、ESLint 加分号。排查用 `npx eslint --print-config src/main.ts`，看最终生效值。

### 3. monorepo 共享配置的依赖位置

把配置抽成 `@repo/eslint-config` 并导出 flat config 数组，子包只写 `export { default } from "@repo/eslint-config"`。插件依赖要声明在这个包的 `dependencies` 里，不能只放根 `package.json`：flat config 的 `import` 从配置文件位置向上找 `node_modules`，pnpm 严格结构下子包拿不到根依赖，会报 `Cannot find package "typescript-eslint"`。

### 4. 老插件没有 flat config

内部插件只提供 `plugin:xxx/recommended` 时，用 `@eslint/eslintrc` 的 `FlatCompat` 过渡，`baseDirectory` 传 `import.meta.dirname`（需 Node 20.11 以上）。兼容层只适合过渡，长期等插件自己支持 flat config。

### 5. lint-staged 传入被忽略的文件

lint-staged 把暂存文件路径直接拼在命令后面，包含生成的 `.d.ts` 时，ESLint 9 会输出 `File ignored because of a matching ignore pattern`，配合 `--max-warnings=0` 直接失败。命令后加 `--no-warn-ignored`，或用 glob 提前过滤。
