# 测试情况

项目仍处于早期阶段。下面分开列出已经验证和尚未验证的内容。

## 自动测试

`./scripts/mac.sh check` 运行前端测试（Vitest）、Rust 单元测试、调度线程集成测试、TypeScript 类型检查、生产构建、格式检查和 Clippy。测试使用模拟的鼠标发送接口，不向系统发送点击。

## 实机验证

### macOS（Apple Silicon，macOS 26.6.2）

- 0.1.0 在独立接收窗口上验证了真实点击：单点、三点依次点击、指定时刻、倒计时。四个完整任务共收到 7 次点击，全部命中。
- 两次指定时刻任务中，首次按下分别比设定时间晚 21 毫秒和 33 毫秒。样本太少，不代表精度指标。
- 取消任务、同名进程替换和等待中窗口移动，均未发出点击。
- 0.3.0 检查了实机界面和输入行为，**没有重新做真实点击验证**。

### Windows 11 x64

- 0.3.1 在一台电脑上用独立接收窗口验证：单点倒计时命中 1 次；两点依次点击，累计 3 次全部命中；选点时按 Esc 保留原有点位。

## 尚未验证

- 多显示器、混合缩放、负坐标
- 锁屏、睡眠、切换用户、修改系统时间
- 管理员权限窗口、UAC、远程桌面
- macOS 14、15 和干净系统上的安装、升级、卸载
- 高负载下的定时延迟统计
- GitHub Actions 工作流尚未在远端运行过
- 代码签名与 Apple 公证

## 测试工具

| 文件 | 用途 |
| --- | --- |
| [qa/target.html](../qa/target.html) | 浏览器离线靶场 |
| `qa/receiver-mac.m` | macOS 接收窗口，用 `./scripts/mac.sh receiver` 编译 |
| `qa/receiver-win.c` | Windows 接收窗口，`cl /utf-8 qa\receiver-win.c /Fe:Receiver.exe user32.lib gdi32.lib` |
| `qa/test-picker.sh` | macOS 选点层自检 |
| `qa/picker-win.c` | Windows 选点层自检 |
