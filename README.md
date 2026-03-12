# Zilocode

Zilocode 是一个最小化复现 `kilocode` 架构的 VS Code 扩展学习项目。
目标是保留核心能力：

- VS Code Extension + Webview（SolidJS）
- 本地 `opencode` 后端进程管理（spawn/health/SSE）
- Sidebar 聊天链路（HTTP + SSE 流式）
- 多 Session 跟踪与 Permission 处理
- Agent Manager 多 worktree 并行能力（最小版）

## 当前状态

当前版本已实现：

- 扩展基础可运行（Sidebar + Agent Manager）
- `ServerManager / ConnectionService / SdkSSEAdapter` 核心链路
- 基础聊天 UI 与事件映射
- worktree 状态持久化、轮询统计、session terminal 基础能力

## 项目结构

```text
zilocode/
├── package.json
├── turbo.json
├── tsconfig.json
└── packages/
    └── zilocode-vscode/
        ├── src/                # Extension Host (Node)
        ├── webview-ui/         # SolidJS Webview
        ├── script/local-bin.ts # 准备 bin/kilo
        ├── esbuild.js
        └── package.json
```

## 环境要求

- Bun `>= 1.3.10`
- VS Code `>= 1.108.0`
- macOS / Linux（Windows 也可运行，但当前主要在 macOS 上验证）

## 本地开发

### 1) 安装依赖

```bash
cd zilocode
bun install
```

### 2) 构建扩展

```bash
bun run --cwd packages/zilocode-vscode compile
```

### 3) 调试运行（F5）

- 用 VS Code 打开 `zilocode` 目录
- 选择 Run and Debug 配置：`Zilocode - Run Extension`
- 按 F5

## 与 opencode/kilocode 的关系

本仓库默认只包含 `zilocode-vscode` 代码。
如果你要复用本地 `kilocode` 的 `opencode`/`sdk` 源码，请按需在 `packages/` 下创建软链接：

```bash
cd zilocode
ln -s ../../kilocode/packages/opencode packages/opencode
ln -s ../../kilocode/packages/sdk/js packages/sdk
```

> `script/local-bin.ts` 会优先使用编译好的 `opencode` 二进制；如果本地无法编译，会生成开发用 shim 启动脚本。

## 常用命令

```bash
# 类型检查
bun run --cwd packages/zilocode-vscode typecheck

# 监听构建
bun run --cwd packages/zilocode-vscode watch

# 生产构建
bun run --cwd packages/zilocode-vscode package
```

## 已知限制

- 当前 UI 是工程化可用版本，不是最终产品视觉稿
- Agent Manager 能力为最小复现版，后续可继续补全高级交互
- 若本地网络或环境限制导致 `opencode` 编译失败，会自动回退到开发 shim 运行方式

## License

MIT
