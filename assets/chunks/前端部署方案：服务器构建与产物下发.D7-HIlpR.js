const n=`# 前端部署方案：服务器构建与产物下发

[[toc]]

> [!TIP]
> 前端部署的核心，是把开发环境中的代码经过依赖安装、项目构建、产物传输、服务器发布、Web 服务配置，最终变成用户可以通过浏览器访问的网站。<br/>
> 本文重点讲清两种主流落地模式：**服务器构建（Server Build）** 与 **产物下发（Artifact Deployment）**，以及企业里更规范的版本化发布与回滚。

## 一、前端部署的整体流程

以一个 Vue / React 项目为例，常见的环境构成是：本地电脑开发、GitLab 或 GitHub 托管代码、Linux 服务器承载站点、Nginx 对外提供访问、Vite 或 Webpack 完成构建。

\`\`\`mermaid
flowchart TD
    A["本地开发 Vue / React"] -->|git push| B["代码仓库 GitLab / GitHub"]
    B --> C["构建与发布 CI/CD"]
    C -->|服务器构建| D["服务器拉代码并执行 build"]
    C -->|产物下发| E["外部构建后传输 dist"]
    D --> F["部署目录 HTML / CSS / JS / 图片"]
    E --> F
    F --> G["Nginx 监听 80 / 443"]
    G --> H["用户浏览器访问"]
\`\`\`

整条链路中，最关键的差异只有一个：**\`npm run build\` 究竟在哪台机器上执行**。这决定了生产服务器需不需要 Node.js 环境，也决定了多台服务器之间如何保证版本一致。

## 二、什么是服务器构建

服务器构建（Server-side Build）指：开发人员提交代码后，部署服务器直接拉取源代码，在服务器上安装依赖并执行构建命令，最终生成 \`dist\` 目录。

以一个 Vue3 + Vite 项目为例，本地目录结构大致如下：

\`\`\`
my-project/
├── src/
├── public/
├── package.json
├── package-lock.json
├── vite.config.js
└── index.html
\`\`\`

代码推送到仓库后，服务器依次执行以下步骤。

### 1. 拉取代码

首次部署直接克隆：

\`\`\`bash
git clone https://gitlab.com/company/my-project.git
\`\`\`

服务器上已存在项目时，后续只需要更新：

\`\`\`bash
git pull origin master
\`\`\`

### 2. 安装依赖

\`\`\`bash
npm install
\`\`\`

生产环境更推荐使用 \`npm ci\`，它会严格按照 lock 文件安装确定版本的依赖，不会改写 \`package-lock.json\`，更适合自动化构建。

\`\`\`bash
npm ci
\`\`\`

### 3. 执行构建

\`\`\`bash
npm run build
\`\`\`

本质上就是执行 \`package.json\` 中定义的脚本：

\`\`\`json
{
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  }
}
\`\`\`

### 4. 生成构建产物

Vite 默认输出到 \`dist\` 目录，文件名自带内容哈希：

\`\`\`
dist/
├── index.html
├── assets/
│   ├── index-a8f3c.js
│   ├── index-b7d2c.css
│   └── logo-c9d1a.png
└── favicon.ico
\`\`\`

### 5. 将产物放入网站目录

\`\`\`bash
cp -r dist/* /usr/share/nginx/html/
\`\`\`

此时 Nginx 就能直接提供这些静态资源。

### 服务器构建的架构

\`\`\`mermaid
flowchart TD
    A["Git 仓库"] --> B["部署服务器"]
    B --> B1["git pull"]
    B1 --> B2["npm ci"]
    B2 --> B3["npm run build"]
    B3 --> C["生成 dist"]
    C --> D["复制到 Nginx 目录"]
    D --> E["网站上线"]
\`\`\`

### 优缺点

优点：

1. 不需要额外的构建服务器，架构简单。
2. 部署流程直观，容易理解和维护。
3. 不需要额外传输构建产物。
4. 适合项目规模小、部署环境简单的场景。

缺点：

1. 服务器必须安装 Node.js、npm 等构建环境。
2. 构建过程占用服务器 CPU 和内存。
3. 多个项目同时构建会互相影响性能。
4. 服务器需要能访问 Git 仓库和依赖源。
5. 构建环境与生产运行环境耦合，环境差异容易引发问题。

## 三、什么是产物下发

产物下发（Artifact Deployment）也叫**构建与部署分离**，与服务器构建最大的区别是：

> 服务器构建：服务器拿到源代码，自己编译生成 \`dist\`。
>
> 产物下发：其他机器负责构建，目标服务器只接收已经构建好的 \`dist\`。

负责构建的机器可以是开发人员本地电脑，也可以是 Jenkins、GitLab Runner、GitHub Actions 或专门的 CI/CD 构建机。企业中更常见的是由 Jenkins 或 GitLab Runner 完成构建，再把产物下发到生产服务器。

### 1. 具体流程

以一台 Jenkins 构建服务器 + 两台生产服务器为例：

\`\`\`mermaid
flowchart TD
    A["GitLab 代码仓库"] --> B["Jenkins 构建服务器<br/>npm ci → npm run build"]
    B --> C["构建产物 dist.tar.gz"]
    C -->|"SCP / SFTP / rsync"| D["生产服务器 A<br/>解压 dist → Nginx"]
    C -->|"SCP / SFTP / rsync"| E["生产服务器 B<br/>解压 dist → Nginx"]
\`\`\`

这个模式下，生产服务器不需要安装 Node.js，也不需要安装项目依赖，只需要具备：

- Linux 系统
- Nginx
- 接收文件的权限
- 对应的网站部署目录

### 2. 落地步骤

假设 Jenkins 已经把代码拉到 \`/var/jenkins/workspace/my-project/\`。

**第一步：执行构建**

\`\`\`bash
npm ci
npm run build
\`\`\`

构建成功后得到 \`dist\` 目录。真正需要下发的只有 \`dist\`，而不是整个项目。

**第二步：压缩产物**

\`\`\`bash
cd /var/jenkins/workspace/my-project

tar -czf dist.tar.gz dist/
\`\`\`

压缩的意义在于：减少传输数据量、降低大量小文件传输的开销、方便按版本归档、便于服务器统一解压发布。

**第三步：通过 SSH 传输到服务器**

以 \`192.168.1.100\` 为例：

\`\`\`bash
scp dist.tar.gz root@192.168.1.100:/tmp/
\`\`\`

也可以直接同步目录：

\`\`\`bash
rsync -avz dist/ root@192.168.1.100:/var/www/my-project/
\`\`\`

常见传输方式对比如下：

| 方式  | 特点                                 |
| ----- | ------------------------------------ |
| scp   | 直接复制文件，简单直接               |
| rsync | 支持增量同步，适合文件较多的场景     |
| sftp  | 基于 SSH 的文件传输与目录管理        |

**第四步：服务器接收并解压**

\`\`\`bash
ssh root@192.168.1.100
\`\`\`

\`\`\`bash
mkdir -p /var/www/my-project

tar -xzf /tmp/dist.tar.gz \\
  -C /var/www/my-project \\
  --strip-components=1
\`\`\`

解压后的目录结构：

\`\`\`
/var/www/my-project/
├── index.html
└── assets/
    ├── index-a8f3c.js
    └── index-b7d2c.css
\`\`\`

**第五步：Nginx 提供访问服务**

\`\`\`nginx
server {
    listen 80;
    server_name example.com;

    root /var/www/my-project;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /assets/ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }
}
\`\`\`

其中 \`try_files $uri $uri/ /index.html;\` 是为了解决 Vue Router、React Router 等前端 History 路由的问题：用户直接访问 \`https://example.com/user/profile\` 时，Nginx 找不到对应的物理文件，就回退到 \`index.html\`，再由前端路由接管页面渲染。

## 四、两种模式的区别

| 对比维度                     | 服务器构建           | 产物下发             |
| ---------------------------- | -------------------- | -------------------- |
| 构建位置                     | 生产服务器           | Jenkins / CI 服务器  |
| 生产服务器是否需要 Node.js   | 需要                 | 不需要               |
| 生产服务器是否需要装依赖     | 需要                 | 不需要（构建机需要） |
| 生产服务器接收的内容         | 源代码               | \`dist\` 构建产物      |
| 服务器资源消耗               | 较高                 | 较低                 |
| 部署速度                     | 受服务器构建速度影响 | 主要受传输速度影响   |
| 环境隔离                     | 较弱                 | 较好                 |
| 多服务器部署                 | 每台都要构建         | 一次构建，多台下发   |
| 版本一致性                   | 需要额外控制         | 更容易保证           |

举个实际例子。假设有三台生产服务器：

\`\`\`
192.168.1.100
192.168.1.101
192.168.1.102
\`\`\`

采用服务器构建时，三台机器各自拉代码、各自安装依赖、各自构建，构建环境一旦有差异（Node 版本、依赖源、系统库），产物就可能不一致。

采用产物下发时，只构建一次，再把同一份产物分发到三台机器：

\`\`\`mermaid
flowchart TD
    A["Jenkins"] --> B["npm run build"]
    B --> C["dist.tar.gz"]
    C --> D["服务器 A"]
    C --> E["服务器 B"]
    C --> F["服务器 C"]
\`\`\`

这也是中大型企业更倾向 CI/CD 构建 + 产物下发的原因：**构建一次，多处复用，版本天然一致**。

## 五、更规范的做法：版本化部署

产物下发还有一个潜在问题：如果每次都直接覆盖 \`/var/www/my-project/\`，而用户恰好在这个时刻访问页面，就可能出现：

- HTML 已更新，但 JS 还没更新
- 浏览器请求到旧版本资源，但文件已被删除
- 页面短暂白屏
- 静态资源 404

因此生产环境通常会在产物下发的基础上，再加一层**版本化目录 + 软链接切换**。

### 1. 目录结构

\`\`\`
/var/www/my-project/
│
├── releases/
│   ├── 20261201-001/
│   │   ├── index.html
│   │   └── assets/
│   │
│   ├── 20261202-001/
│   │   ├── index.html
│   │   └── assets/
│   │
│   └── 20261203-001/
│       ├── index.html
│       └── assets/
│
└── current -> releases/20261203-001/
\`\`\`

- \`releases\`：存放历史发布版本
- \`20261203-001\`：本次部署版本
- \`current\`：软链接，始终指向当前正在使用的版本

Nginx 只需要指向软链接：

\`\`\`nginx
server {
    listen 80;
    server_name example.com;

    root /var/www/my-project/current;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }
}
\`\`\`

### 2. 发布新版本

假设本次构建版本是 \`20261204-001\`，先把产物完整传到对应目录：

\`\`\`
/var/www/my-project/releases/20261204-001/
\`\`\`

确认文件完整后，再切换软链接：

\`\`\`bash
cd /var/www/my-project

ln -sfn releases/20261204-001 current-new

mv -Tf current-new current
\`\`\`

这样切换是原子操作，Nginx 既不需要重新构建项目，通常也不需要重启。

### 3. 快速回滚

新版本有问题时，把软链接切回上一个版本即可：

\`\`\`bash
cd /var/www/my-project

ln -sfn releases/20261203-001 current-new

mv -Tf current-new current
\`\`\`

这就是前端部署中的快速回滚，整个回滚耗时基本等于一次文件系统操作。

> [!WARNING]
> 软链接切换只能降低发布瞬间的文件不一致风险，并不能单独解决所有缓存问题。浏览器缓存、CDN 缓存，以及旧版本 HTML 引用已被清理的静态资源，仍需配合资源保留策略处理。生产环境建议保留最近若干个 release 目录，不要构建完立刻清空历史版本。

## 六、CI/CD 与两种模式的关系

常见的几个概念先对齐：

- **CI**：持续集成（Continuous Integration）
- **CD**：持续交付 / 持续部署（Continuous Delivery / Deployment）
- **Jenkins**：自动化构建与部署工具
- **GitLab CI**：GitLab 提供的流水线能力
- **Runner**：真正执行构建任务的执行器
- **Artifact**：构建产生的制品

一句话概括：**CI/CD 是自动化流程，服务器构建和产物下发是这个流程中不同的实现方式。**

一条典型的 Jenkins 前端部署流水线包含这些阶段：

1. **Checkout**：从 Git 仓库拉取代码
2. **Install**：\`npm ci\` 安装依赖
3. **Build**：\`npm run build\` 生成 \`dist\`
4. **Package**：打包产物并生成版本号
5. **Transfer**：通过 SSH / SCP 将产物传到目标服务器
6. **Deploy**：解压到新版本目录，切换 \`current\`
7. **Verify**：检查 HTTP 状态、页面与静态资源是否正常

对应的简化版 Jenkinsfile：

\`\`\`groovy
pipeline {
    agent any

    environment {
        SERVER = 'root@192.168.1.100'
        APP_DIR = '/var/www/my-project'
        VERSION = "\${BUILD_NUMBER}"
    }

    stages {
        stage('拉取代码') {
            steps {
                checkout scm
            }
        }

        stage('安装依赖') {
            steps {
                sh 'npm ci'
            }
        }

        stage('项目构建') {
            steps {
                sh 'npm run build'
            }
        }

        stage('打包产物') {
            steps {
                sh 'tar -czf dist.tar.gz -C dist .'
            }
        }

        stage('下发产物') {
            steps {
                sh """
                ssh \${SERVER} 'mkdir -p \${APP_DIR}/releases/\${VERSION}'

                scp dist.tar.gz \${SERVER}:/tmp/dist-\${VERSION}.tar.gz

                ssh \${SERVER} '
                  tar -xzf /tmp/dist-\${VERSION}.tar.gz -C \${APP_DIR}/releases/\${VERSION}
                '
                """
            }
        }

        stage('切换版本') {
            steps {
                sh """
                ssh \${SERVER} '
                  cd \${APP_DIR} &&
                  ln -sfn releases/\${VERSION} current-new &&
                  mv -Tf current-new current
                '
                """
            }
        }
    }
}
\`\`\`

这只是教学用的简化示例。真实流水线还需要配置 SSH 凭据、部署权限、历史版本清理、部署校验和失败自动回滚。

## 七、容易忽略的部署细节

上线出问题，很多时候不是构建失败，而是部署配置没处理好。

### 1. 环境变量

不同环境使用不同的接口地址，常见的做法是按环境拆分文件：

\`\`\`
.env.development
.env.test
.env.production
\`\`\`

\`\`\`bash
# 测试环境
VITE_API_BASE_URL=https://test-api.example.com
\`\`\`

\`\`\`bash
# 生产环境
VITE_API_BASE_URL=https://api.example.com
\`\`\`

构建时指定模式：

\`\`\`bash
npm run build -- --mode production
\`\`\`

> [!WARNING]
> Vite 的环境变量会被编译进前端代码，属于完全公开的信息，绝不能放数据库密码、私钥等敏感内容。

### 2. 静态资源缓存

Vite 默认给产物文件名加上内容哈希，例如 \`index-a8f3c.js\`、\`index-b7d2c.css\`，这类文件内容变化则文件名变化，可以长期强缓存：

\`\`\`nginx
location /assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
}
\`\`\`

但 \`index.html\` 不建议长期缓存，否则用户可能一直停留在旧版本入口文件上，新版本发布后也感知不到。

### 3. 前端部署不等于后端部署

| 类型            | 部署内容                    | 是否需要常驻进程 |
| --------------- | --------------------------- | ---------------- |
| Vue / React SPA | HTML、CSS、JS               | 通常不需要       |
| Node.js SSR     | Node.js 服务端代码          | 需要             |
| Java 后端       | JAR / WAR                   | 需要             |
| Python 后端     | Python 应用代码             | 需要             |

普通 Vue、React 单页应用构建完成后本质就是一堆静态文件，Nginx 直接托管即可。但 Nuxt SSR、Next.js SSR 这类项目不能只把静态目录丢给 Nginx，还需要部署对应的服务端运行环境。

## 八、选型建议

| 场景                   | 推荐方式                             |
| ---------------------- | ------------------------------------ |
| 个人项目、简单网站     | 本地构建 + SCP                       |
| 小型企业项目           | 服务器构建                           |
| 多人协作项目           | Jenkins / GitLab CI 构建             |
| 多台生产服务器         | 一次构建 + 多服务器产物下发          |
| 对稳定性要求高         | 产物下发 + 版本化部署 + 回滚         |
| SSR 项目               | 构建 + 服务端运行进程部署            |

需要真正掌握的主线是这五块：

1. **构建原理**：\`npm install\`、\`npm ci\`、\`npm run build\`、\`dist\` 产物
2. **文件传输**：SSH、SCP、SFTP、rsync
3. **Web 服务**：Nginx、静态资源目录、反向代理、History 路由
4. **自动化部署**：Jenkins、GitLab CI、Runner、Pipeline
5. **发布管理**：版本目录、软链接切换、灰度发布、回滚

最后强调一个容易混淆的点：**构建服务器和生产服务器不一定是同一台机器。** 在较规范的企业架构中，通常是这样划分角色的：

- 构建服务器：拉代码、安装依赖、编译、打包
- 制品存储：保存构建好的版本，例如 Nexus、Harbor（镜像制品）或对象存储
- 部署服务器：接收制品、发布文件
- Nginx：对外提供前端页面

这些角色可以分布在不同机器上，也可以在小型环境中合并到一台。想真正吃透这套流程，建议亲手搭一次「Git 提交 → 自动构建 → dist 打包 → SSH 下发 → Nginx 发布 → 版本回滚」的完整链路。
`;export{n as default};
