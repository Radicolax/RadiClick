# RadiClick

[简体中文](README.md) | English

A scheduled clicker for macOS and Windows. Pick one or more spots on the screen, set a clock time or a countdown, and RadiClick clicks them once per your settings, then stops. It never loops forever.

The app's user interface is in Simplified Chinese.

<p>
  <img src="docs/images/single.png" width="260" alt="Single-point schedule">
  <img src="docs/images/split.png" width="260" alt="Separate schedule for each point">
  <img src="docs/images/randomdark.png" width="260" alt="Countdown with random delay, dark mode">
</p>

App names and coordinates in the screenshots are sample data.

## Features

- Run at a clock time (any date) or after a countdown (1 s to 99:59:59)
- 1 to 999 clicks per point
- Multiple points, either in list order or each on its own schedule
- Fixed or random interval between clicks (100 to 60,000 ms)
- Checks the target window before each click and stops if it is covered, moved or replaced. Missed clicks are never replayed
- Runs locally: no account, ads or telemetry. Points and tasks are kept in memory only

## Download

Get a build from [Releases](../../releases).

| Platform | File |
| --- | --- |
| macOS 14+, Apple Silicon | `RadiClick_0.3.1_arm64.dmg` |

There is no prebuilt Windows 11 x64 package yet; [build from source](#build-from-source). Windows needs the Microsoft Edge WebView2 Runtime.

The macOS build is **not code-signed or notarized**, so your system will warn you the first time. Download only from this repository and verify the file against `SHA256SUMS`. Try to open the app once, then choose "Open Anyway" under System Settings → Privacy & Security. Grant Accessibility permission when asked.

## Limits

- Try it on a harmless target first. [qa/target.html](qa/target.html) is an offline test page.
- Targets are screen positions. Keep the screen awake and unlocked and the window unchanged.
- The window check cannot detect scrolling or page reflow inside the same window.
- "Sent" means the system accepted the event, not that the target app acted on it.
- There is no hard real-time guarantee.
- Follow the terms of the software you use it on. Some services forbid automated clicking.

## Build from source

Requires Node.js 24, Rust stable (1.82+) and the platform build tools.

```sh
# macOS (Command Line Tools)
npm ci
./scripts/mac.sh check
./scripts/mac.sh package
```

```powershell
# Windows (Visual Studio C++ tools, Windows SDK, WebView2, Rust MSVC x64)
npm ci
npm run check
npm run tauri build -- --bundles nsis
```

Built with Tauri 2, React 19, TypeScript, Vite and Rust. Implementation and testing notes are in [docs/](docs/) (Chinese).

## License

[MIT](LICENSE). Third-party dependencies keep their own licenses.
