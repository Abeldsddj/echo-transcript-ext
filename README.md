# EchoVideo 字幕同步 · v2.0.1

登录 ANU Canvas 后打开首页，扩展会把已勾选课程的 EchoVideo 字幕按课程、周次和日期存成 `.vtt`。适用于 Windows 和 macOS 的 Chrome / Edge 111+，无需构建。

## 给朋友（Windows）一键安装：直接转发给 Codex 的口令

把下面一句复制给能操作本机文件的 Codex。浏览器加载、登录和授权由你亲自确认。

```text
请在我的 Windows 电脑上从 https://github.com/Abeldsddj/echo-transcript-ext 安装「EchoVideo 字幕同步」v2.0.1，先读 docs/for-ai-codex.md，按手册用普通权限安装到 %USERPROFILE%\Documents\EchoTranscriptExt，带我在常用的 Chrome 或 Edge 手动加载、检查下载询问和第三方 Cookie 提示并自行登录 Canvas，在桌面创建指向实际下载目录下 EchoTranscripts 的同名 Junction，遇到同名项就跳过，不覆盖文件、不改默认下载位置、不运行包内脚本，只统计新增非空 .vtt 数量，不读字幕正文、不读取或上传账号信息。
```

**[手动安装指南](docs/install-guide.md)** · [Codex 安装手册](docs/for-ai-codex.md) · [下载 v2.0.1 ZIP](https://github.com/Abeldsddj/echo-transcript-ext/releases/download/v2.0.1/echo-transcript-ext-v2.0.1.zip) · [下载 main 源码](https://github.com/Abeldsddj/echo-transcript-ext/archive/refs/heads/main.zip)

发行包内的两份指南位于根目录，文件名为 `INSTALL-GUIDE.md` 和 `FOR-AI-CODEX.md`。

## 日常使用

- **零点击同步**。首次加载后刷新 [ANU Canvas](https://canvas.anu.edu.au/) 首页。自动同步默认开启，无需逐个点视频。若提示激活，请在任一门有录像的课里打开一次 **Class Recordings**。
- **静默下载**。在支持 [`downloads.ui`](https://developer.chrome.com/docs/extensions/reference/api/downloads#method-setUiOptions) 的浏览器中，批量保存期间 0 下载气泡，完成约 2 秒后尝试恢复。同一浏览器配置的其他窗口也会受影响。询问保存位置是独立的浏览器设置。
- **增量去重**。正常同步跳过已下载项，缺失时可点“一键补抓”。“重下本课”可能产生副本。只有学校已提供且你有权访问的字幕才能保存。

在浏览器的实际下载目录中，标准路径为 `EchoTranscripts/<COURSE_CODE>/W<WW>_<YYYY-MM-DD>_<TITLE>.vtt`，例如：

```text
EchoTranscripts/
└── COMP1100/
    └── W01_2026-03-02_Introduction.vtt
```

文件为 UTF-8 WebVTT，可独立使用。配合 Canvas-KB 时只需导入本地 `EchoTranscripts` 一次。Windows 桌面联接指向同一目录，macOS 可把原目录拖到 Finder 侧边栏。

## 隐私

扩展在本机运行，使用当前浏览器会话访问 ANU Canvas 和 EchoVideo（默认 `echo360.net.au`），必要时通过学校的课程工具登录流程激活访问。字幕在本地处理和保存，浏览器保留下载记录和同步进度。无遥测，不向开发者或其他第三方上传账号信息、课程数据或字幕。诊断报告仅在你主动操作时复制或保存。请只下载获准使用的内容。

## English quick start · Windows and macOS

1. Download the [v2.0.1 release](https://github.com/Abeldsddj/echo-transcript-ext/releases/download/v2.0.1/echo-transcript-ext-v2.0.1.zip) or [source ZIP](https://github.com/Abeldsddj/echo-transcript-ext/archive/refs/heads/main.zip). Extract it to a new permanent folder. Keep the files there.
2. In Chrome or Edge 111+, visit `chrome://extensions` or `edge://extensions`, enable **Developer mode**, choose **Load unpacked**, then select the `extension` folder containing `manifest.json`.
3. For silent saves, turn off **Ask where to save each file** or **Ask me what to do with each download** in Downloads settings. This affects all downloads. Keep your download location unchanged.
4. Sign in to ANU Canvas and refresh the Dashboard. If prompted, open **Class Recordings** once, in a new window if Edge blocks third-party cookies. Look under `EchoTranscripts` in your downloads folder. Automatic sync skips saved captions. During a batch the download bubble may be hidden across all windows of that profile.

The extension uses your existing Canvas and EchoVideo sessions. Captions and sync state stay local. No analytics or developer uploads. Only save material you are authorized to download.

## Tests & license

From the source repository with Node.js 22.7+ or 24, run `node --test tests/*.test.mjs`. No package installation is required.

[MIT License](LICENSE) © 2026 Abeldsddj
