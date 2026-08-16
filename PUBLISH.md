# 发布到 DSH 插件市场（awesome-dsh-plugin 收录指南）

现状（2026-08-15）：
- 仓库已上线：https://github.com/zaiwenJ/dsh-cdp-browser （`dsh-plugin` topic 已加）
- 收录 PR 已提交：https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/927
- profile 依赖已切换为 `github:zaiwenJ/dsh-cdp-browser`（不再依赖本地 file: 链接）

## 收录流程（真实流程，以 contributing.md 为准）

策展仓库的流程比我最初以为的简单——**不需要改 plugins.json**：

1. 在 `README.md`（英文）与 `README.zh.md`（中文）的「Tools & Capabilities /
   工具与能力」分类下**各加一行**：

   ```markdown
   - [owner/repo](https://github.com/owner/repo) - One-line description ending with a period.
   - [owner/repo](https://github.com/owner/repo) — 一句话描述，以句号结尾。
   ```

2. 前置要求（全部满足）：
   - `dsh.bundle` manifest + `cordis.patch.yml`（本仓库 ✓）
   - 真实可运行的代码（5 个 cdp_* 工具 ✓）
   - 仓库加 `dsh-plugin` topic（✓ 已加）
   - 描述只写功能、不带营销词
3. 提 PR → 维护者合并 → 网站自动重建（plugins.json 由构建脚本从 README 生成，
   dsh-market 缓存 TTL 1 小时）→ 「发现」页出现带中英描述的功能卡片。

可选加分项（本次未做）：在 `data/screenshots.json` 加截图条目（1-8 张，
GitHub 托管的 https URL），市场详情页会以 App Store 风格展示。

## 安装命令（市场收录后用户将看到）

```
dsh plugin --profile web add github:zaiwenJ/dsh-cdp-browser
```

本机 profile 已用同源安装并验证模块可加载。

## 本地开发提示

- 源码仍在工作区 `plugins/dsh-cdp-browser/`（git 仓库，push 到 GitHub）。
- 修改发布后需 bump 版本并重新 `pnpm add github:...`（profile 侧是 tarball 副本）。
- `registry-entry.json` 仅作注册表 schema 参考（构建脚本自动生成，无需手工维护）。
