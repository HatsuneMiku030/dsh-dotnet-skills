# .NET 技能 · dsh-dotnet-skills

把 dotnet/skills 上 .NET 团队维护的 agent skills 安装成普通技能，并提供侧栏管理页：按上游分组安装/更新/移除、自动检查上游提交、可选中文说明、每个对话单独启用。

Installs the .NET team agent skills from github.com/dotnet/skills as ordinary skills, with a sidebar page to install, update and remove upstream groups, auto-check upstream commits, optional Chinese descriptions, and per-conversation activation.

## 截图

![侧栏管理页：上游分组、安装状态与一键更新](docs/manager-page.png)

![分组展开后的子技能列表（中文说明 + English 原文）](docs/manager-skills.png)

## 功能

- 从 github.com/dotnet/skills 读取上游分组与技能，按分组安装 / 更新 / 移除
- 自动检查上游新提交，标出哪些分组有更新
- 中文说明：为上游分组和技能提供手写中文 Gloss，并写入已安装技能的 description
- 侧栏管理页：分组列表、技能展开、一键全部安装、中文覆盖率
- 按对话启用：通过「Skills 管理」插件开关，不影响已安装文件

## 安装

### 从 npm（推荐，支持一键更新）

在 DeepSeek Harness 的 **插件 → 添加插件** 中输入包名：

```text
@hatsunemiku030/dsh-dotnet-skills
```

或者命令行：

```sh
dsh plugin --profile desktop add @hatsunemiku030/dsh-dotnet-skills
```

安装后在插件列表打开对应开关；之后每次发版，插件页的 **刷新** 会显示 **Update available**，点 **Update** 即可升级。

### 从源码 / 本地目录

```sh
git clone https://github.com/HatsuneMiku030/dsh-dotnet-skills.git
dsh plugin --profile desktop add ./dsh-dotnet-skills/bundle
```

也可以解压发行包后，在 **插件 → 添加插件** 选择解压出来的 `bundle` 文件夹（本地安装是链接安装，之后不要移动或删除它）。

要求 DeepSeek Harness **0.2.2-rc.5** 同系列版本（`engines.dsh` 会在安装时检查）。

## 开发

没有构建步骤，纯 JavaScript。

```sh
npm install      # 安装测试用的 devDependencies
npm test         # 运行测试
npm run pack:check
```

## 发布

见 [RELEASING.md](RELEASING.md)。核心流程：改版本号 → `git tag v<version>` → 推送 tag → GitHub Actions 自动发布到 npm。

## 许可证

MIT。第三方组件与上游材料见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
