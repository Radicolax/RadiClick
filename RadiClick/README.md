# RadiClick · 定时点击

简体中文 | [English](README.en.md)

在指定时刻或倒计时结束后，点击你选定的屏幕位置。执行完本轮设置就停止，不会无限循环。支持 macOS 和 Windows。

<p>
  <img src="docs/images/single.png" width="260" alt="单点定时界面">
  <img src="docs/images/split.png" width="260" alt="多点分别定时界面">
  <img src="docs/images/randomdark.png" width="260" alt="深色模式下的倒计时与随机间隔">
</p>

截图中的应用名和坐标为示例数据。

## 功能

- **两种定时方式**：指定时刻（今天、明天或任意日期），或倒计时（1 秒至 99:59:59）
- **单点**：每个位置可设 1 至 999 次点击
- **多点依次点击**：按列表顺序逐个执行，可调整顺序
- **多点分别定时**：每个位置有自己的时间和次数
- **点击间隔**：固定值，或在 100 至 60,000 毫秒范围内随机抽取
- **目标复核**：点击前检查目标窗口，发现被遮挡、移动或替换时停止，且不补点
- **本地运行**：无账号、广告或遥测。点位和任务只保存在内存中，退出即清除

## 下载

在 [Releases](../../releases) 页面下载。

| 系统 | 文件 | 说明 |
| --- | --- | --- |
| macOS 14 及以上，Apple Silicon | `RadiClick_0.3.1_arm64.dmg` | 拖到“应用程序”后打开 |

Windows 11 x64 暂不提供安装包，请[从源码构建](#从源码构建)。运行需要 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)，Windows 11 通常已自带。

macOS 安装包**没有经过代码签名或 Apple 公证**，系统首次运行时会拦截。请只从本仓库的 Releases 下载，并用 `SHA256SUMS` 核对文件。打开一次后，到“系统设置 → 隐私与安全性”点“仍要打开”。首次选点时，按提示在“辅助功能”中授权 RadiClick。

## 使用方法

1. 选择“指定时刻”或“倒计时”，输入时间。可以直接粘贴 `09:30:15`、`093015` 或 `9:30`。
2. 点“选取位置”，在目标窗口上单击。可用方向键微调，回车确认，Esc 取消。选点这一下不会传给目标应用。
3. 核对应用名、坐标、时间和次数。
4. 点“开始定时”或“开始倒计时”。窗口可以最小化。等待中随时可以取消。

程序界面为简体中文。

### 时间规则

- 多点分别定时使用倒计时时，所有位置从同一时刻开始倒数。
- 每组最后一次点击与下一组开始至少相隔 200 毫秒，有冲突时无法启动。
- 开启随机延迟后，每次点击完成时在设定范围内抽取下一次的等待时长。系统调度和目标复核也需要时间，实际间隔可能更长。

## 使用前请注意

- **先在不重要的目标上试一次。** 可以用自带的[离线靶场](qa/target.html)（下载后用浏览器打开）。
- 目标按屏幕位置定位。请保持屏幕唤醒和解锁，窗口与页面内容不动，到点前松开鼠标和修饰键。
- 窗口检查识别不了同一窗口内的滚动、网页重排或控件替换。
- “已发送”只表示系统事件已提交，结果请在目标应用中确认。
- 这是定时辅助工具，不提供硬实时精度保证。
- 请遵守目标软件和网站的使用条款。部分平台禁止自动点击。

## 从源码构建

需要 Node.js 24、Rust stable（1.82 及以上）和各平台的编译工具。

macOS（需安装 Command Line Tools）：

```sh
npm ci
./scripts/mac.sh check     # 测试、类型检查、格式和 Clippy
./scripts/mac.sh dev       # 开发模式
./scripts/mac.sh package   # 生成 .app 和 .dmg
```

Windows（需安装 Visual Studio C++ 桌面开发工具、Windows SDK、WebView2 和 Rust MSVC x64 工具链）：

```powershell
npm ci
npm run check
npm run tauri dev
npm run tauri build -- --bundles nsis
```

产物位于 `src-tauri/target/release/bundle`。直接运行 Vite 只能看到界面，网页没有选点和点击能力。

## 项目结构

```text
src/                React + TypeScript 界面
src-tauri/src/      Rust 任务调度
src-tauri/native/   选点与系统接口（mac.m、windows.c）
qa/                 测试靶场和选点自检
docs/               实现说明和测试情况
```

技术栈：Tauri 2、React 19、TypeScript、Vite、Rust。

- [实现说明](docs/decisions.md)
- [测试情况与已知缺口](docs/testing.md)
- [更新记录](CHANGELOG.md)

## 许可证

[MIT](LICENSE)。第三方依赖遵循各自的许可证。
