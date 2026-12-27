# Windows 安装指南｜EchoVideo 字幕同步 v2.0.1

## 用 Codex 安装

把下面一句复制给能操作本机文件的 Codex，并告诉它你平时用 Edge 还是 Chrome。登录、授权和加载扩展都由你自己确认。

```text
请在我的 Windows 电脑上从 https://github.com/Abeldsddj/echo-transcript-ext 安装「EchoVideo 字幕同步」v2.0.1，先读 docs/for-ai-codex.md，按手册用普通权限安装到 %USERPROFILE%\Documents\EchoTranscriptExt，带我在常用的 Chrome 或 Edge 手动加载、检查下载询问和第三方 Cookie 提示并自行登录 Canvas，在桌面创建指向实际下载目录下 EchoTranscripts 的同名 Junction，遇到同名项就跳过，不覆盖文件、不改默认下载位置、不运行包内脚本，只统计新增非空 .vtt 数量，不读字幕正文、不读取或上传账号信息。
```

**已有可信 ZIP？** 把本地压缩包交给 Codex，使用这句口令即可。

```text
请在 Windows 上用我指定的本地 ZIP 安装「EchoVideo 字幕同步」v2.0.1，无需另行下载，先只读查看包内 FOR-AI-CODEX.md 或 docs/for-ai-codex.md，按手册用普通权限安装到 %USERPROFILE%\Documents\EchoTranscriptExt，带我手动加载、检查下载设置、自行登录 Canvas 并在桌面创建 EchoTranscripts 目录联接，已有同名项就跳过，不覆盖文件、不改默认下载位置、不运行包内脚本，只统计非空 .vtt 数量，不读字幕正文、不读取或上传账号信息。
```

## 自己手动装（无需写代码）

从 [GitHub 仓库](https://github.com/Abeldsddj/echo-transcript-ext) 下载 [v2.0.1 发行包](https://github.com/Abeldsddj/echo-transcript-ext/releases/download/v2.0.1/echo-transcript-ext-v2.0.1.zip)，也可以选 **Code → Download ZIP**（[main.zip](https://github.com/Abeldsddj/echo-transcript-ext/archive/refs/heads/main.zip)）。已有可信安装包可直接开始。源码 ZIP 会多一层 `echo-transcript-ext-main` 文件夹。

用你平时登录 ANU Canvas 的那个浏览器窗口。Edge 和 Chrome 选一个装就行，版本需为 111 或更高。下面的英文是英文版 Windows 和浏览器里的按钮名称。

### 第 1 步　把压缩包完整解压（Extract All）

1. 按 `Win + E` 打开文件资源管理器（File Explorer），在“下载 / Downloads”里找到收到的 `.zip` 文件。
2. **右键点 ZIP → 全部提取 / Extract All**。不要双击进压缩包里直接安装。
3. **如目标位置已存在，请停止，不要覆盖、合并或删除任何文件。** 在目标位置框按 `Ctrl + A`，粘贴 `%USERPROFILE%\Documents\EchoTranscriptExt`，点“提取 / Extract”。如果这个框不识别路径，就点“浏览 / Browse”，到“文档 / Documents”里新建 `EchoTranscriptExt` 文件夹并选它。
4. 提取完成后，打开刚才的普通文件夹，找到里面的 `extension`。有些压缩包多套了一层同名文件夹，再点进去一层就能看到它。

```text
文档 / Documents
└─ EchoTranscriptExt
   └─ extension          ← 第 2 步选这一层
      ├─ manifest.json
      ├─ background.js
      ├─ content.js
      └─ popup.html      （还有其他文件）
```

**装好后别删、别移动这个解压出来的文件夹。** 浏览器每次都要从这里加载扩展。原来的 ZIP 可以另存。先让这个文件夹窗口开着，第 2 步找不到路径时用得上。

### 第 2 步　把扩展加到浏览器（Load unpacked）

在浏览器按 `Ctrl + L` 选中顶部地址栏，粘贴下面对应的地址，按回车。只看自己用的那一行。

| 浏览器 | 地址 | 打开“开发人员模式 / Developer mode” |
| --- | --- | --- |
| Edge | `edge://extensions` | 看页面左侧边栏或左下角。窗口窄时先点左上角的三条横线。 |
| Chrome | `chrome://extensions` | 看页面右上角的开关。 |

1. 打开开关后，点页面上方的**“加载解压缩的扩展 / Load unpacked”**。
2. 在弹出的窗口中进入“文档 → EchoTranscriptExt”，若有 `echo-transcript-ext-main` 先打开它，再点选 **`extension`**，再点“选择文件夹 / Select Folder”。**选直接装着 `manifest.json` 的那一层**。不要选外层 `EchoTranscriptExt`，也不用单独点 `manifest.json`。这个窗口可能只显示文件夹，看不到文件很正常。
3. 页面上出现“EchoVideo 字幕同步”卡片，开关已打开，就装好了。点浏览器右上角的拼图图标“扩展 / Extensions”，找到“EchoVideo 字幕同步”。Chrome 点旁边的图钉（Pin），Edge 点眼睛图标或“…”里的“在工具栏上显示 / Show in toolbar”。

**在选择窗口里找不到文件夹？** 切回第 1 步的文件资源管理器，双击进入能看到 `manifest.json` 的 `extension` 文件夹。按 `Alt + D` 再按 `Ctrl + C` 复制地址。切回“选择文件夹”窗口，按 `Alt + D`、`Ctrl + V`、回车，再点“选择文件夹”。

### 第 3 步　关掉每份字幕都询问保存位置的开关（Downloads）

还是在地址栏粘贴对应地址并回车。找到下面这项，**把开关关掉**。记下这页的“位置 / Location”，第 4 步要用。**不要更改默认下载位置。**

| 浏览器 | 地址 | 要关闭的那一项 |
| --- | --- | --- |
| Edge | `edge://settings/downloads` | 每次下载都询问我该做什么 / Ask me what to do with each download |
| Chrome | `chrome://settings/downloads` | 下载前询问每个文件的保存位置 / Ask where to save each file before downloading |

这也会影响这个浏览器的其他下载。如果想保留询问，可以跳过这一步，每份字幕可能都要自己确认保存。

**v2.0.1 静默下载**　浏览器支持且允许时，扩展用 [`downloads.ui`](https://developer.chrome.com/docs/extensions/reference/api/downloads#method-setUiOptions) 在批量下载期间隐藏下载浮窗（0 气泡）。如要查看进度，按 `Ctrl + J`。

### 第 4 步　打开 Canvas 首页，看看字幕有没有保存（First check）

1. **照常登录 ANU Canvas，打开首页（Dashboard）就行。** 如果安装前已经开着，按 `Ctrl + R` 刷新一下。扩展会在后台自动同步已勾选课程的 `.vtt` 字幕，以后只补新增内容，已下载的不会重复下载。不用逐门进课，也不用点视频。
2. 约 10 秒后点工具栏的扩展图标。看到“后台同步中”、已勾选的课程和“已下载”进度就表示开始了。首轮可能要等几分钟。图标可能显示 `…`、`3/12` 或 `✓`。如果出现 `!`，打开弹窗看提示，再查下面的排障表。
3. 点弹窗里的**“打开下载目录”**，双击 `EchoTranscripts`，再进课程代码或课程名文件夹。默认位置是 `下载\EchoTranscripts\<课程名>\`，改过下载位置就看第 3 步的“位置”。

例如，看到 `COMP1100\W01_2026-03-02_Introduction.vtt`，文件大小大于 0，就说明字幕已经存到电脑上了。Windows 有时会隐藏 `.vtt` 后缀。**绿色对勾只表示这一轮处理完了**，没有字幕的课不会生成文件。

文件名开头的 `W01` 是从找到的第一节录像所在周估算的，可能和学校教学周不同。日期不详时会显示 `W00_日期未知`。

### 可选　把字幕文件夹放到桌面（只做一次）

Chrome / Edge 限制扩展只能把字幕存到浏览器下载目录下的 `EchoTranscripts`，不能直接指定桌面路径。用 Windows 的目录联接（Junction）就能从桌面打开同一批文件。无需管理员权限，其他下载仍放在原来的位置。AI 已经建好的话，直接打开桌面的 `EchoTranscripts` 即可。尚无字幕时会新建空的字幕目录。

如果第 3 步显示的是默认“下载”文件夹，且桌面和下载目录都在本机 NTFS 磁盘上，按 `Win` 键搜索 **Windows PowerShell**，正常打开，复制下面整段粘贴并按回车。改过下载位置时，请按 Codex 手册核对实际路径。桌面或下载目录由 OneDrive 等云盘管理时，请先确认同步范围，避免上传字幕。

```powershell
$OutputDir = Join-Path $env:USERPROFILE 'Downloads\EchoTranscripts'
$Desktop = [Environment]::GetFolderPath('DesktopDirectory')
$DeskLink = Join-Path $Desktop 'EchoTranscripts'
if (Test-Path -LiteralPath $DeskLink) {
    Write-Warning '桌面已有同名项，已跳过，未做改动。'
} elseif (-not (Test-Path -LiteralPath (Split-Path -Parent $OutputDir) -PathType Container)) {
    Write-Warning '未找到下载目录，请核对实际下载位置。'
} else {
    if (-not (Test-Path -LiteralPath $OutputDir)) {
        New-Item -ItemType Directory -Path $OutputDir -ErrorAction Stop | Out-Null
    }
    if (-not (Test-Path -LiteralPath $OutputDir -PathType Container)) {
        throw 'EchoTranscripts is not a directory. Stop without changes.'
    }
    New-Item -ItemType Junction -Path $DeskLink -Target $OutputDir -ErrorAction Stop | Out-Null
    Get-Item -LiteralPath $DeskLink | Select-Object -Property LinkType
}
```

建好后，打开 `桌面\EchoTranscripts\<课程代码>\` 就能看到持续更新的字幕。**两处是同一份文件，从桌面文件夹里删除字幕，下载目录里的那份也会消失。** 如果提示同名或创建失败，保留原来的文件夹，用扩展的“打开下载目录”即可。

## 以后怎么用

- **平时照常用 Canvas。** 同步成功后 10 分钟内切换页面不会反复全量扫描。开启自动同步时，浏览器大约每 4 小时检查一次。关掉浏览器后会暂停，下次打开 Canvas 可以接着下载。
- **先看课程前的勾。** 扩展按 Canvas 在读列表默认勾选。展开“其他课程”可以加选往期课程，取消勾选会停止后续同步，已保存的文件会保留。读不到 Canvas 列表时会参考 EchoVideo 的学期信息，仍分不清时可能全选，请检查一下。
- **“立即同步全部”** 只检查已勾选的课程，跳过已下载项。有缺失或失败时，按钮会变成**“一键补抓”**。关掉“自动同步”后也能手动点。通常直接在弹窗点一次就够了。
- **“重下本课”** 会把整门课再下载一遍。已有文件会保留，可能多出带编号的副本。只想补一两份时，先用“一键补抓”。

## 卡住了，先看这里

| 你看到的情况 | 接下来怎么做 |
| --- | --- |
| 提示找不到清单文件（Manifest file is missing） | 回到第 1 步确认已完整解压，再选直接含 `manifest.json` 的 `extension` 文件夹。 |
| 启动浏览器时提示关闭开发者扩展 | 确认是自己装的“EchoVideo 字幕同步”后，保留启用，不要点“关闭扩展 / Disable”。 |
| 同步时看不到下载浮窗 | 扩展会在下载字幕时临时隐藏浮窗，整批保存完约 2 秒后尝试恢复。期间同一浏览器配置下的其他窗口也可能不弹提示，按 `Ctrl + J` 可查看下载记录。 |
| 旧版浏览器仍弹出下载浮窗 | 若仍弹出菜单，可在 Edge 的 `edge://settings/downloads` 关闭“下载开始时显示下载菜单 / Show downloads menu when a download starts”，或在 Chrome 的 `chrome://settings/downloads` 关闭“下载完成后显示下载内容 / Show downloads when they're done”。手动关闭会持续影响其他下载。 |
| 弹出“另存为 / Save As” | 先处理当前窗口，再按第 3 步设置。取消过保存的，在弹窗点“一键补抓”。 |
| 提示“需登录”或“等待 Canvas” | 在安装扩展的同一个浏览器里自己登录 Canvas，刷新首页。升级后如浏览器询问新增的 Canvas 访问权限，请先核对再决定是否允许。 |
| 提示“需激活”或读不到选课信息 | 在 Canvas 里点一次任意课程的 **Class Recordings（课程录像）**。如有条款，请自行阅读并决定是否同意。如果 Edge 阻止第三方 Cookie 或页面空白，点 **Load Class Recordings in a new window**（在新窗口打开课程录像）。无需全局允许第三方 Cookie。若后台仍受限，保持这门课的录像列表打开，再点“立即同步全部”或“一键补抓”。 |
| “无字幕”或缺了几节 | 新录像可能还在转写，约 6 小时后会再次检查。有分页提示就翻到后面看看。学校没提供或限制访问的字幕可能无法保存。 |
| 显示“冷却中” | 学校服务器繁忙或限制了请求。单节出错时会先跳过它，其他录像照常下载。如果顶部显示“冷却中”，同一站点的课程会一起等到提示时间，反复刷新或补抓也不能提前重试。 |
| 已下载，但文件找不到 | 点“打开下载目录”，也看看 `EchoTranscripts\Recovered`。原文件名被浏览器拒绝时，备用文件名类似 `Lecture_1.vtt`。 |
| 删了字幕想找回 | 在弹窗点“一键补抓”。浏览器识别删除可能稍慢。如果清空过下载记录，扩展可能仍显示已下载。等同步结束，点课程卡片的“重下本课”并确认。 |
| 已有同名安装目录 | 停止解压。先在扩展管理页检查版本。如果已加载 v2.0.1，可直接刷新 Canvas 验证。不要覆盖原文件或卸载扩展，卸载可能丢失同步进度。 |

**还没解决？** 出问题后，点弹窗底部的“复制诊断信息（已脱敏）”。复制不了就点“下载报告”。先自己看一眼，确认没有姓名、学号、邮箱或字幕正文，需要求助时优先只提供错误码。不要发账号、登录截图、字幕文件或网络抓包。

扩展会用当前浏览器的登录状态访问 Canvas 和 EchoVideo，读取选课信息并尝试激活录像访问。字幕在本地处理，扩展不下载视频，不向开发者或第三方上传字幕或账号信息。请只保存你有权下载的内容。电脑上会留下字幕、下载记录和同步进度。

界面和上面不一样时，可以对照 [Edge 加载扩展图解](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading) 和 [Chrome 加载扩展图解](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)。下载选项可参考 [Edge 下载设置](https://learn.microsoft.com/en-us/troubleshoot/microsoft-edge/development/download-failures) 和 [Chrome 下载设置](https://support.google.com/chrome/answer/95759?hl=en)。
