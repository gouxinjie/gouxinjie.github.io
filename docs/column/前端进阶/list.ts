import { transformMenuList } from "../../utils/functions";

// 前端进阶/通用专题相关
const frontendAdvanceList = [
  {
    text: "性能优化",
    collapsed: false,
    items: [
      {
        text: "防抖和节流函数细节"
      },
      {
        text: "NProgress页面加载进度条原理"
      },
      {
        text: "VitePress首屏加载优化实战"
      },
      {
        text: "前端图片加载优化全链路方案"
      },
      {
        text: "前端图片瀑布流实现方案详解"
      },
      {
        text: "顶部阅读进度条的方案实现"
      },
      {
        text: "Web Worker 与主线程优化"
      },
      {
        text: "requestIdleCallback时间切片"
      },
      {
        text: "资源预加载策略与骨架屏白屏优化"
      },
      {
        text: "为什么从微信下载的图片变模糊了？"
      },
      {
        text: "代码分割与分包策略"
      }
    ]
  },
  {
    text: "架构与原理",
    collapsed: false,
    items: [
      {
        text: "import动态导入使用与高级应用"
      },
      {
        text: "客户端和服务器端渲染区别"
      },
      {
        text: "构建时Hash与ContentHash的差异详解"
      },
      {
        text: "前端运行时与编译时的理解"
      },
      {
        text: "微前端方案对比与实践"
      },
      {
        text: "Vite 与 Webpack 构建原理对比"
      },
      {
        text: "Tree Shaking 与 sideEffects 配置"
      }
    ]
  },
  {
    text: "工程化",
    collapsed: false,
    items: [
      {
        text: "前端发版后实现提醒用刷新页面策略"
      },
      {
        text: "移动端H5适配方案实践"
      },
      {
        text: "普通H5跳转微信APP完整梳理"
      },
      {
        text: "网站主题切换的原理与最佳实践"
      },
      {
        text: "前端 Monorepo 指南"
      },
      {
        text: "大文件上传与断点续传"
      },
      {
        text: "前端部署方案：服务器构建与产物下发"
      },
      {
        text: "ESLint、Prettier 与 Stylelint 工程化落地"
      },
      {
        text: "浏览器兼容方案：Browserslist、Babel 与 polyfill"
      },
      {
        text: "前端单元测试：Vitest 入门与实践"
      },
      {
        text: "Source Map 与线上错误监控"
      },
      {
        text: "发布 npm 包与私有源"
      }
    ]
  },
  {
    text: "网络安全",
    collapsed: false,
    items: [
      {
        text: "前端常用加密方式"
      }
    ]
  },
  {
    text: "数据埋点",
    collapsed: false,
    items: [
      {
        text: "神策埋点"
      },
      {
        text: "埋点 SDK 设计与上报机制"
      },
      {
        text: "无痕埋点与曝光停留统计"
      }
    ]
  },
  {
    text: "设计原则",
    collapsed: false,
    items: [
      {
        text: "软件设计五大核心原则"
      }
    ]
  },
  {
    text: "登录鉴权",
    collapsed: false,
    items: [
      {
        text: "APP扫码登录的实现原理"
      },
      {
        text: "邀请新用户返利链接的实现原理"
      },
      {
        text: "现代桌面应用跳转浏览器登录方案解析"
      },
      {
        text: "Token无感刷新（双token）方案"
      },
      {
        text: "单点登录SSO原理"
      }
    ]
  }
];

export const transformFrontendAdvanceList = (path: string, isFilterList: boolean = false) => {
  return transformMenuList(frontendAdvanceList, path, isFilterList);
};
