# 前端单元测试：Vitest 入门与实践

[[toc]]

单元测试真正的门槛不是写 `expect`，而是把测试接进现有的构建链路：别名能解析、组件能编译、环境变量能读、CI 里能稳定跑完。Vitest 之所以在 Vite 项目里快速普及，就是因为它复用了同一套配置和转换管线，这几件事几乎不用重新配一遍。

## 一、为什么选 Vitest

| 对比项 | Jest | Vitest |
| --- | --- | --- |
| 模块格式 | 默认 CJS，ESM 需要额外转换 | 原生 ESM，直接跑源码 |
| 配置复用 | 需要单独维护 transform、moduleNameMapper | 复用 Vite 的插件、别名、define |
| 监听模式 | 重新跑相关文件 | 基于模块图做 HMR 式重跑 |
| 进程模型 | 多进程 worker | 默认 forks，可切 threads |
| API | 自成一套 | 兼容 Jest 的 `describe`、`it`、`expect` |

最后一条很关键：从 Jest 迁移时大部分用例不用改，真正要动的是 mock 工厂、定时器和配置。项目已经在用 Vite 时再引入 Jest，等于维护第二套构建配置。

## 二、安装与配置

```bash
npm i -D vitest jsdom
```

Vue 项目再加 `@vue/test-utils`，React 项目加 `@testing-library/react @testing-library/dom @testing-library/jest-dom`。

```ts
// vitest.config.ts
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./tests/setup.ts"],
      include: ["src/**/*.{test,spec}.{js,jsx,ts,tsx}"],
      clearMocks: true,
      restoreMocks: true
    }
  })
);
```

`defineConfig` 必须从 `vitest/config` 导入，从 `vite` 导入虽然也能跑，但 `test` 字段没有类型提示。`mergeConfig` 把项目的插件、`resolve.alias`、`define` 全部带进测试环境，这也是测试里能直接 `import "@/utils/date"` 的原因。

> [!WARNING]
> `mergeConfig` 只接受对象。如果 `vite.config.ts` 导出的是 `defineConfig(({ mode }) => ({ ... }))` 这样的函数，合并会直接报错，需要先调用一次拿到对象，或者把公共部分拆成单独文件供两边引用。

`globals: true` 让 `describe`、`it`、`expect` 不用逐个 import，代价是 TypeScript 要在 `tsconfig.json` 的 `compilerOptions.types` 里补上 `"vitest/globals"`，否则编辑器会把它们标红。

`clearMocks` 在每个用例前清空调用记录，`restoreMocks` 还原 `vi.spyOn` 建立的间谍。两个都打开，能避免上一个用例的 mock 状态污染下一个。

## 三、测试环境：jsdom 还是 happy-dom

Vitest 本身不提供 DOM，只能跑纯逻辑；组件测试必须选一个环境实现。

| 维度 | jsdom | happy-dom |
| --- | --- | --- |
| 实现方式 | 按 Web 标准较完整地模拟 | 轻量重写，追求速度 |
| 启动速度 | 较慢 | 快，大项目差距明显 |
| API 覆盖 | 广，边缘行为更接近浏览器 | 部分布局、样式 API 缺失 |
| 适用场景 | 依赖真实 DOM 行为的组件 | 大量纯渲染与交互断言 |

默认建议 jsdom，遇到慢到影响开发体验再整体切 happy-dom，而不是逐个文件混用。确实需要按文件指定时，在文件顶部写 docblock：

```ts
// @vitest-environment happy-dom
```

这一行必须放在文件最前面，且只影响当前文件。

## 四、Vue 组件测试

```vue
<script setup lang="ts">
import { ref } from "vue";

const props = withDefaults(defineProps<{ initial?: number }>(), { initial: 0 });
const count = ref(props.initial);
</script>

<template>
  <button type="button" @click="count++">{{ count }}</button>
</template>
```

```ts
import { mount } from "@vue/test-utils";
import Counter from "../src/components/Counter.vue";

describe("Counter", () => {
  it("点击按钮后数字自增", async () => {
    const wrapper = mount(Counter, { props: { initial: 1 } });
    await wrapper.get("button").trigger("click");
    expect(wrapper.text()).toBe("2");
  });
});
```

`trigger` 返回的是 `nextTick` 的 Promise，不 `await` 就直接断言，读到的仍是渲染前的文本。这个坑在 CI 上表现为随机失败，本地因为机器快偶尔能过，非常难查。

`mount` 会渲染子组件，`shallowMount` 会把子组件替换成 stub。测交互用 `mount`，测父组件传参用 `shallowMount`，不要为了跑得快全用后者，否则子组件的事件链永远测不到。

## 五、React 组件测试

```tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Counter from "./Counter";

it("点击按钮后数字自增", async () => {
  const user = userEvent.setup();
  render(<Counter initial={1} />);

  await user.click(screen.getByRole("button"));

  expect(screen.getByText("2")).toBeInTheDocument();
});
```

`toBeInTheDocument` 来自 jest-dom，在 `tests/setup.ts` 里 `import "@testing-library/jest-dom/vitest"` 引入一次即可。

`@testing-library/react` v16 把 `@testing-library/dom` 改成了 peer 依赖，只装前者会在运行时报找不到模块，所以安装命令里两个都要写。自动清理依赖全局的 `afterEach`，关掉 `globals` 后需要自己调用 `cleanup`。

## 六、mock：vi.fn、vi.mock 与 vi.spyOn

`vi.fn` 用来造一个可控函数，适合替换回调、接口方法：

```ts
const onSubmit = vi.fn().mockResolvedValue({ ok: true });

await onSubmit({ id: 1 });

expect(onSubmit).toHaveBeenCalledWith({ id: 1 });
```

`vi.mock` 替换整个模块，工厂函数会被提升到文件顶部，因此不能引用外层的普通变量：

```ts
const mocks = vi.hoisted(() => ({
  fetchUser: vi.fn()
}));

vi.mock("../src/api/user", () => ({ fetchUser: mocks.fetchUser }));

mocks.fetchUser.mockResolvedValue({ id: 1, name: "张三" });
```

直接写 `vi.mock("../src/api/user", () => ({ fetchUser }))` 而 `fetchUser` 定义在下面，运行时会报「找不到变量」或者拿到 `undefined`，原因就是提升后工厂先执行了。需要保留原模块其他导出时，给工厂加上 `importOriginal` 参数，先 `await` 出真实模块再覆盖单个导出。

`vi.spyOn` 只适合监听对象上的方法，比如 `localStorage.getItem`；对 ESM 的模块导出无效，因为导出绑定是只读的，强行 spy 会抛 `TypeError`，这种情况只能回到 `vi.mock`。

## 七、异步与定时器

```ts
it("1 秒后回调执行一次", async () => {
  vi.useFakeTimers();
  const fn = vi.fn();
  setTimeout(fn, 1000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(fn).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});
```

用 `advanceTimersByTimeAsync` 而不是同步版本：被测试代码里如果有 `await`，同步推进只会执行定时器回调，不会等微任务队列清空，断言时状态还停在中间。测试结束务必 `vi.useRealTimers()`，否则同一文件后面的用例全部继承假时钟，定时器回调再也不触发。

## 八、覆盖率、UI 与 related

```bash
npm i -D @vitest/coverage-v8
```

```ts
test: {
  coverage: {
    provider: "v8",
    reporter: ["text", "html", "lcov"],
    include: ["src/**/*.{ts,vue}"],
    exclude: ["src/main.ts", "src/**/*.d.ts"],
    thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 }
  }
}
```

`@vitest/coverage-v8` 的版本必须和 `vitest` 主版本一致，否则启动时直接报找不到 provider，提示信息里不会告诉你版本不匹配。`include` 决定统计口径：写宽了把配置文件和入口也算进分母，覆盖率被稀释；写窄了未测试的文件根本不进统计，数字好看但没有意义。

阈值建议新项目从行覆盖 60 起步，稳定后再往上抬。一上来就设 90，团队的第一反应是加 `/* v8 ignore */`，而不是补测试。

UI 模式需要额外安装 `@vitest/ui`，它提供用例树、耗时排序和源码定位，排查「哪个用例慢」比终端输出直观，默认进入监听模式，只适合本地。`vitest related` 只跑与指定文件有静态导入关系的用例，适合接 lint-staged；动态 `import()` 和别名间接引用不一定能识别，改动公共工具函数时还是跑全量。

```bash
npx vitest --ui
npx vitest related src/utils/date.ts --run
```

## 九、CI 与常见坑

```yaml
- run: npx vitest run --coverage --reporter=dot
```

`run` 明确表示跑一次就退出。Vitest 在检测到 `CI=true` 时本身也会关闭监听，但显式写出来可以避免本地脚本和 CI 行为不一致。`--coverage` 会额外跑一遍统计，耗时明显增加，可以只在主分支或合并请求上开启。

### 1. ESM 互操作

有些包只提供 CJS，`import { parse } from "legacy-pkg"` 在 Node 里能过，在 Vitest 里报「没有导出 parse」，改成 `import legacyPkg from "legacy-pkg"` 再解构即可。反过来，依赖里有未编译的 ESM 语法时，把它加进 `test.server.deps.inline` 让 Vite 处理，比在 `optimizeDeps` 里逐个试更可靠。

### 2. 环境变量与别名丢失

单独新建 `vitest.config.ts` 却没有 `mergeConfig`，`resolve.alias`、`define`、`import.meta.env` 的注入全部失效，测试里 `@/` 开头一律找不到。另一个高频问题是环境变量：只有 `VITE_` 前缀的变量会进 `import.meta.env`，`.env.test` 只在 mode 为 `test` 时加载，想读 `.env.local` 里的值必须显式 `loadEnv`。

### 3. 快照的维护成本

快照测试写起来最省事，维护起来最贵。组件结构一改，几十个 `.snap` 同时失效，评审时几乎没人会逐行看 diff，直接 `-u` 更新，快照就退化成了「记录当前实现」。只对真正稳定的序列化结果（配置生成、协议报文）用快照，UI 结构用断言查关键文本和角色。
