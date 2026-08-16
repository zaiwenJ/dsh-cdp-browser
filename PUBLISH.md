# 发布到 DSH 插件市场（awesome-dsh-plugin 收录指南）

现状：本插件已装入你的 profile（全局生效），会在市场的「已安装」页显示。
但「已安装」页对本地 `file:` 插件只显示名称 + 版本 + 链接路径，**不显示描述**。
要让它带着中文宣传语出现在「发现」页，需要走社区策展注册表：

```
发现页 = awesome-dsh-plugin.com/plugins.json（社区仓库策展，237 个插件）
条目格式见 registry-entry.json（本目录已备好草稿）
```

## 三步发布

1. **建 GitHub 仓库** `dsh-cdp-browser`
   - 把本目录（plugins/dsh-cdp-browser/）整个推上去，保持根目录结构：
     `package.json`、`cordis.patch.yml`、`dsh/`、`README.md`、`LICENSE`
   - 包名/导出已经是 GitHub 安装就绪状态（`exports["./dsh"]` + `dsh.bundle.patch`）。

2. **替换 registry-entry.json 里的占位符**
   - `YOUR-GITHUB-USERNAME` → 你的 GitHub 用户名（共 3 处）。

3. **向策展仓库提 PR**
   - 仓库：`https://github.com/awesome-dsh-plugin/awesome-dsh-plugin`
   - 把 `registry-entry.json` 的内容按字母序合并进他们的插件列表（对应
     `plugins.json`），提交 PR，等维护者合并。
   - 合并后 1 小时内（注册表缓存 TTL 60 分钟）「发现」页出现你的卡片：
     中文描述、分类（tools = 工具与能力）、安装按钮。

## 宣传语（已按事实校正）

你提的「Chrome 侧边栏扩展」说法与本插件实际形态不同——它不是浏览器扩展，
而是 CDP 连接器（需手动开一次调试端口）。市场描述已改成等价的准确表述：

> 让 DSH 直接操控你的浏览器，无需视觉能力：零 spawn 连接已开启调试端口的
> Chrome/Edge，截图、像素断言、执行页面 JS，全程无需反复授权。

## 发布后的安装命令

```
dsh plugin --profile web add github:<你的用户名>/dsh-cdp-browser
```

发布后建议把本地 profile 的 `file:` 依赖换成 GitHub 版（`dsh plugin remove`
旧条目再 add），这样源码搬走/删除项目文件夹也不影响插件。
