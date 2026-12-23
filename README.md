# Play RX 简体中文汉化版

Windows 版 **Play RX** 的简体中文汉化安装包。Play RX 用普通 USB WiFi 网卡接收模拟图传与 HDZero 数字图传画面，本仓库提供界面和安装程序均已汉化的版本。

**中文汉化来自 CloudyFpv。**

## 下载

- [`PlayRX-Setup-0.9.3.74-汉化版.exe`](PlayRX-Setup-0.9.3.74-汉化版.exe) — 最新完整汉化安装包（0.9.3.74，约 4.7 MB，含自定义应用图标）
- [`PlayRX-Setup-0.9.3.43-汉化版.exe`](PlayRX-Setup-0.9.3.43-汉化版.exe) — 上一版汉化安装包（0.9.3.43，约 4.5 MB）

也可在 [Releases](https://github.com/cloudyfpv/playrx-zh-cn/releases) 页面下载带版本号的发布附件。

## 安装

1. 下载上面的安装包并双击运行
2. 按提示选择安装位置并完成安装
3. 首次运行时如提示 WebView2 运行环境缺失，请按提示安装 Microsoft Edge WebView2 Runtime
4. 插入 USB WiFi 网卡（建议 USB 3.0 接口），启动 Play RX

> 安装界面与程序界面均为简体中文。原版英文安装包未做修改，两者可共存。

## 汉化内容

- **应用界面**：主界面、实时画面、机位、画面节点、网卡与扫描、设置、日志、更新内容等全部用户可见文案
- **状态与提示**：扫描状态、锁定状态、USB 检测报告、错误提示、操作反馈等
- **更新日志**：`web/changelog.js` 中历次版本更新说明
- **安装程序**：欢迎页、许可协议、安装位置、组件选择、安装进度、完成页等 NSIS 界面文案
- **应用图标**：原版 `PlayRX.exe` 未内嵌图标，桌面/开始菜单快捷方式会显示系统默认图标；0.9.3.74 汉化版已为 `PlayRX.exe` 注入琥珀色「RX」高清图标（16–256px 多尺寸，小尺寸单独优化清晰度），安装后快捷方式直接显示（见 [`playrx_icon.png`](playrx_icon.png) / [`playrx_icon.ico`](playrx_icon.ico)）
- 0.9.3.74 基于原版 `PlayRX-Setup-0.9.3.74.exe` 制作，约 9,600 个汉字

`web/` 目录保留了最新版（0.9.3.74）汉化后的界面源文件（`app.js`、`arx.js`、`changelog.js`、`index.html`、`pilot.html`），便于查阅翻译内容；安装包内已包含这些文件。

## 说明

- 专名保留英文：HDZero、OBS、USB、OSD、SNR 等
- 汉化版与原版功能完全一致，未改动任何程序逻辑
- 与 HDZero / Divimath 官方无关联

## 许可

原版软件版权归其作者所有；本仓库仅提供中文界面翻译与打包产物。
