# 发布说明

## 1. 一次性改名（已完成）

仓库已经指向 `@hatsunemiku030` 和 `HatsuneMiku030`。以后要换 scope 或 GitHub 账号，重跑：

```sh
node scripts/configure.mjs --scope @你的npm用户名 --github 你的GitHub用户名
```

它会同步修改：

- `bundle/package.json` 的 `name`（以及 repository / homepage / bugs / author）
- `bundle/cordis.patch.yml` 里插件行的 `name`
- `bundle/client.js` 里 `window.__ModuleLoader__.load({ id })`
- `README.md` 与 `bundle/README.md` 里的包名与仓库地址（`bundle/README.md` 就是 npm 页面上显示的那份）

检查 `git diff` 后提交。**三处名称必须一致**，否则 DSH 找不到模块。

## 2. GitHub 仓库（已完成）

`origin` 已指向 `https://github.com/HatsuneMiku030/dsh-dotnet-skills.git`，`main` 已推送，仓库为公开状态。

```sh
git push origin main
```

## 3. 配置 npm（待做）

1. 在 npmjs.com 注册用户 **`hatsunemiku030`**（scope 就是用户名，公开包免费，不需要建 organization）。
2. 打开账号的 **Two-factor authentication**（免费，TOTP 应用即可）。
3. 生成 **Automation** 类型的 npm token。
4. GitHub 仓库 **Settings → Secrets and variables → Actions** 新建 `NPM_TOKEN`。

## 4. 发布新版本

1. 改 `bundle/package.json` 的 `version`（语义化版本）。
2. 提交、打 tag、推送：

```sh
git add -A
git commit -m "release: v2.0.1"
git tag v2.0.1
git push origin main --tags
```

3. `Publish to npm` workflow 自动执行 `npm publish --access public --provenance`。tag 名必须与 `bundle/package.json` 的 `version` 完全一致（workflow 会先校验再发布）。
4. 也可本地手动发布：`cd bundle && npm publish --access public --registry https://registry.npmjs.org`（本机 npm 指向国内镜像时，不加 `--registry` 会发布失败）。

## 5. 验证更新链路

在一台没装过本地 link 版本的 DSH 上：插件页输包名安装 → 插件页刷新应显示已安装 → 发布 patch 版本后再刷新，应出现 **Update available** → 点更新并确认页面与选择器正常。

## 注意

- npm 公开包免费；不要设成私有（私有包需要付费）。
- `engines.dsh` 现在是 `>=0.2.0-0 <0.3.0-0`，用于包含 0.2.x 预发布版；升级 DSH 大版本前先验证再放宽。
- 已发布的 npm 版本不能删除，只能 deprecate；打 tag 前先 `npm run pack:check` 确认内容。
- 每次 push 到 `main`，`.github/workflows/ci.yml` 会跑测试；发布 workflow 只在推 `v*` tag 时触发。
