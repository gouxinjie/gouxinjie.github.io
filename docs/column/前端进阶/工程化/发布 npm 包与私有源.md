# 发布 npm 包与私有源

[[toc]]

> [!TIP]
> 发包的难点从来不是 `npm publish` 这一条命令，而是版本策略、产物白名单、tag 管理和私有源鉴权。<br/>
> 下面按「包长什么样 → 怎么发 → 发错了怎么办 → 私有源怎么搭 → CI 怎么接」的顺序讲。

## 一、包的目录与 package.json

```text
@acme/utils/
├── src/index.ts
├── dist/{index.mjs, index.cjs, index.d.ts}
├── package.json
└── README.md、LICENSE
```

`package.json` 决定「别人装到什么」和「怎么引用」：

```json
{
  "name": "@acme/utils",
  "version": "1.4.2",
  "description": "Acme 前端公共工具函数",
  "license": "MIT",
  "files": ["dist"],
  "main": "./dist/index.cjs",
  "module": "./dist/index.mjs",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.mjs",
      "require": "./dist/index.cjs"
    }
  },
  "sideEffects": false,
  "peerDependencies": { "vue": "^3.4.0" },
  "publishConfig": { "access": "public" },
  "scripts": {
    "build": "tsup src/index.ts --format esm,cjs --dts",
    "prepublishOnly": "npm run build"
  }
}
```

- `name`：带 scope 的 `@acme/utils` 默认私有，发布时必须 `--access public` 或写 `publishConfig.access`。
- `files`：发布白名单，只有列出的内容进 tarball，优先级高于 `.npmignore`。用白名单而不是黑名单，避免把测试、源码、密钥发出去。
- `main` / `module` / `types` 与 `exports`：前三个是老打包器与 TypeScript 的入口（`module` 不是 Node 标准字段，但 Rollup、webpack 都认）；`exports` 是现代解析入口，优先级更高。**`types` 条件必须写在 `exports` 最前**，`default` 放最后，否则 TypeScript 可能解析不到类型。
- `sideEffects: false`：告诉打包器没被用到的导出可以 tree-shaking。样式、polyfill 有副作用，不能随便设 false。
- `prepublishOnly`：只在 `npm publish` 前执行，适合放构建，避免把旧 `dist` 发出去。

> [!WARNING]
> `files` 只写 `["dist"]` 时，`README.md`、`LICENSE`、`package.json` 仍会被自动带上，但 `src` 不会。如果 `dist` 没构建出来，你会发出一个只有 `package.json` 的空包，npm 不会报任何错。

## 二、语义化版本与 npm version

版本号格式是 `MAJOR.MINOR.PATCH`，含义与升级命令一一对应：

| 场景 | 命令 | 版本变化 |
|------|------|----------|
| 修 bug，不改 API | `npm version patch` | 1.4.2 → 1.4.3 |
| 新增向后兼容的功能 | `npm version minor` | 1.4.2 → 1.5.0 |
| 不兼容的破坏性变更 | `npm version major` | 1.4.2 → 2.0.0 |
| 发预发布版 | `npm version prerelease --preid=beta` | 1.4.2 → 1.4.3-beta.0 |

`npm version` 会自动改 `package.json`、生成 commit、打 `v1.4.3` tag。只想改版本号用 `npm version patch --no-git-tag-version`。`0.x.y` 阶段常把 `minor` 当破坏性变更用，因为规范里 `0.x` 不视为稳定 API，团队内部包建议尽早发 `1.0.0`。

## 三、npm publish 流程

发布前先确认身份和目标源，避免发错 registry：

```bash
npm login
npm whoami
```

再用 `npm pack --dry-run` 干跑一次，检查 tarball 里到底有什么。确认无误后发布，带 scope 的包第一次必须加 `--access public`，免费账号不支持私有包：

```bash
npm publish --access public
```

开了两步验证的账号，交互式发布会索要动态码；脚本里用 `--otp` 直接传六位码：

```bash
npm publish --access public --otp=123456
```

> [!WARNING]
> 不带参数的 `npm publish` 默认打 `latest` tag，任何一次发布都会立刻成为所有 `npm install` 的默认版本。日常迭代请用 `--tag next`，确认稳定后再把 `latest` 指过去。

## 四、dist-tag：latest 与 next

dist-tag 是版本号之外的别名，`npm install pkg` 默认解析 `latest`。典型节奏是 `1.5.0-beta.0`、`1.5.0-beta.1` 一直发到 `next`，验证通过后发正式版 `1.5.0` 到 `latest`，再删掉 `next`。

```bash
npm publish --tag next          # 发到 next，不污染 latest
npm dist-tag ls @acme/utils     # 查看所有 tag 指向
npm dist-tag add @acme/utils@1.5.0 latest
npm dist-tag rm @acme/utils next
```

`latest` 还能用来止损：假设 `1.5.0` 上线后发现严重 bug 且已过删除窗口，最快的办法是把 `latest` 指回旧版本。

```bash
npm dist-tag add @acme/utils@1.4.2 latest
```

新安装的用户会拿到 `1.4.2`；已经锁在 `^1.5.0` 的项目不受影响，仍需发 `1.5.1` 修复。

## 五、unpublish 与 deprecate

`npm unpublish` 的限制很严：发布后 **72 小时内**、周下载量低于 300、且没有被其他包依赖，才能自行删除（`npm unpublish @acme/utils@1.5.0 --force`）。超窗口只能联系 npm 支持，且同一版本号永久不可再次发布。

大多数情况正确的做法是 `deprecate`：包仍可安装，但安装时会打印警告，指引用户升级；取消弃用把消息传空字符串即可。弃用不是删除，已安装的项目不会自动升级，它只是把「这个版本有问题」写进 registry 元数据。

```bash
npm deprecate @acme/utils@"<1.4.2" "该版本存在内存泄漏，请升级到 1.4.2 及以上"
```

## 六、用 verdaccio 搭私有源

verdaccio 是轻量私有 npm 代理，零配置即可运行（`npx verdaccio`），未命中的请求会代理到 npmjs。默认监听 `http://localhost:4873`，配置在 `~/.config/verdaccio/config.yaml`（Windows 为 `%APPDATA%\verdaccio\config.yaml`）：

```yaml
storage: ./storage
auth:
  htpasswd:
    file: ./htpasswd
    max_users: 100
uplinks:
  npmjs:
    url: https://registry.npmjs.org/
    timeout: 30s
packages:
  '@acme/*':
    access: $authenticated
    publish: $authenticated
  '**':
    access: $all
    proxy: npmjs
```

- `uplinks`：上游公共源，`timeout` 防止上游卡住拖死本地请求。
- `packages`：按包名匹配权限，`@acme/*` 只允许登录用户读写；`access` / `publish` / `unpublish` 分别是读、发、删三种权限，`$authenticated` 表示任意登录用户，`$all` 表示匿名可读。
- `storage`：tarball 落盘目录，迁移时要连同它一起备份。

给私有源建账号并发布：

```bash
npm adduser --registry http://localhost:4873
npm publish --registry http://localhost:4873
```

> [!WARNING]
> verdaccio 默认允许自助注册。公网部署前必须关闭注册（`max_users: -1`）或接入 LDAP，并配上 HTTPS。私有源一旦暴露，等于把公司内部包全部公开。

## 七、项目侧 .npmrc 按 scope 指向私有源

使用方只需在项目根目录声明 scope 对应的 registry：

```ini
@acme:registry=http://npm.internal.com/
//npm.internal.com/:_authToken=${NPM_TOKEN}
always-auth=true
```

- `@acme:registry` 把 `@acme` 开头的包指向私有源，其余仍走公共源；不要全局改 `registry`，否则会拖慢公共包安装。
- `//npm.internal.com/:_authToken`：把凭证绑定到具体域名，避免 token 被发到其他源。`${NPM_TOKEN}` 从环境变量读，不要写死。
- `always-auth`：让所有请求都带鉴权头，主要用于拉取受保护的 tarball。新版 npm 对 scoped registry 已默认带上 `_authToken`，保留它主要是兼容旧客户端与部分私有源实现。

> [!WARNING]
> 带 token 的 `.npmrc` 绝对不能提交到仓库。正确做法是提交只含 `@acme:registry` 的模板，token 放本地环境变量或 CI secrets。

## 八、CI 自动发布

以 GitHub Actions 为例，token 存到仓库 Secrets（`NPM_TOKEN`），工作流只做「装依赖 → 构建 → 发布」：

```yaml
on:
  push:
    tags: ['v*']

jobs:
  publish:
    runs-on: ubuntu-latest
    permissions: { contents: read, id-token: write }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          registry-url: https://registry.npmjs.org/
      - run: npm ci
      - run: npm publish --access public
        env:
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

`setup-node` 的 `registry-url` 会写好 `.npmrc` 的 registry 行，`NODE_AUTH_TOKEN` 由 npm 自动读取；`id-token: write` 只在用 `--provenance` 生成来源证明时需要。发私有源时把 `registry-url` 换成内网地址，并确保 runner 能访问该域名。

## 九、常见坑

### 1. files 漏配与 README 缺失

本地 `npm link` 正常，发出去却报「找不到模块」，多半是 `files` 没包含 `dist`，或 `prepublishOnly` 没跑。发布前用 `npm pack --dry-run` 看清单，比发布后回滚便宜。另外 npm 页面的说明来自根目录 `README.md`（大小写敏感），`license` 字段缺失则会让很多公司的合规扫描直接拒绝这个依赖。

### 2. 本地缓存导致装了旧版本

刚发的版本，同事 `npm i` 却拿到旧的，通常是三种原因：lock 文件锁着旧版本、公司镜像尚未同步、本地 npm 缓存命中。依次用 `npm view @acme/utils version --registry=<源>` 确认、删掉 lock 对应条目重装、必要时 `npm cache verify`。

### 3. 私有包被公共源解析

只配了 `_authToken` 却没配 scope registry，npm 会去公共源找 `@acme/utils`，报 404 或拉到同名公开包。看到「私有包突然 404」，先确认 `.npmrc` 的 scope 行是否生效。

> 相关阅读：[Tree Shaking 与 sideEffects 配置](<../架构与原理/Tree Shaking 与 sideEffects 配置.md>)
