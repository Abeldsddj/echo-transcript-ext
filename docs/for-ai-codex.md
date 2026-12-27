# FOR-AI-CODEX · Windows 安装协助手册 v2.0.1

**任务**　协助用户在平时登录 ANU Canvas 的 Edge 或 Chrome（主版本 ≥ 111）加载“EchoVideo 字幕同步”。这是可直接加载的 Manifest V3 扩展。只在用户本机 Windows 上操作，使用普通权限，在同一 Windows PowerShell 5.1 或 PowerShell 7 会话按顺序执行所选步骤。若无法操作本机，按 [手动指南](https://github.com/Abeldsddj/echo-transcript-ext/blob/main/docs/install-guide.md) 逐步指导，明确哪些步骤未执行。发行包中可离线查看 `INSTALL-GUIDE.md`。

## 安装边界 / Safety

- 只从 [公开仓库](https://github.com/Abeldsddj/echo-transcript-ext) 或用户明确指定、来源可信的本地 ZIP 安装。无需 GitHub 登录。遇到登录、索要凭据或不明来源就停下。不要使用私人令牌。
- 不运行 `npm install`、构建工具或包内脚本，不改源码。不读写注册表、组策略、浏览器个人资料或 Cookie 文件，不绕过浏览器确认，不索要登录信息。由用户处理所有登录和授权。
- **绝不覆盖、删除或移动已有文件，绝不更改浏览器默认下载目录。** 不在临时目录或“下载”目录解压。安装后保留原目录。
- **Codex 绝不读取字幕正文，绝不读取或上传账号信息。** 不抓取课程页面、网络请求或截图。不输出用户名、完整本机路径、文件名、Cookie、Token、授权头或其他个人信息。字幕验收只在本机统计文件数量和大小，不把资料发到外部。
- 目录异常、策略限制或权限不足时说明阻碍，不要提权或关闭安全软件。下列任一命令报错立即停下，禁止加载半成品。

## 1　选择来源并安装 / Choose one source

先确认用户平时登录 Canvas 的浏览器，将 `$Browser` 设为 `'Edge'` 或 `'Chrome'`。两种方式都先检查唯一安装位置 `%USERPROFILE%\Documents\EchoTranscriptExt`。

```powershell
$ErrorActionPreference = 'Stop'
$Browser = 'Edge'
$Root = Join-Path $env:USERPROFILE 'Documents\EchoTranscriptExt'
if (Test-Path -LiteralPath $Root) {
    throw 'Destination exists. Stop without making changes.'
}
```

已有同名项时停止写入。如果用户确认是之前解压的同一版本，可直接进入下方“校验文件”，跳过所有克隆、下载和解压步骤。

### 方式 A　直接从 GitHub 公开仓库安装

只选下列一种。**有 Git** 时使用普通 HTTPS 克隆，不递归拉取子模块。若目标已存在，禁止执行。克隆成功就直接跳到“校验文件”。

```powershell
git clone https://github.com/Abeldsddj/echo-transcript-ext.git "$Root"
if ($LASTEXITCODE -ne 0) { throw 'Clone failed. Do not reuse the partial directory.' }
```

**没有 Git** 时，无需安装 Git。优先从 [GitHub Releases](https://github.com/Abeldsddj/echo-transcript-ext/releases/tag/v2.0.1) 下载 [echo-transcript-ext-v2.0.1.zip](https://github.com/Abeldsddj/echo-transcript-ext/releases/download/v2.0.1/echo-transcript-ext-v2.0.1.zip)，也可以下载 [main.zip](https://github.com/Abeldsddj/echo-transcript-ext/archive/refs/heads/main.zip)。用浏览器保存为未占用的新文件名，确认实际下载到的 ZIP 路径，接着执行方式 B 的解压步骤。源码分支可能更新，以清单校验为准。

### 方式 B　从本地压缩包安装

用户已提供可信 ZIP 时无需联网下载安装包。先只读查看包内的 `FOR-AI-CODEX.md` 或 `docs/for-ai-codex.md`。如有绝对路径、向上跳转的路径或可疑文件，停止解压。将 `$ZipPath` 设为确认过的实际路径，不按时间猜测，不把路径回显到聊天。

```powershell
$ZipPath = Join-Path $env:USERPROFILE 'Downloads\echo-transcript-ext-v2.0.1.zip'
if (-not (Test-Path -LiteralPath $ZipPath -PathType Leaf) -or
    [IO.Path]::GetExtension($ZipPath) -ne '.zip') {
    throw 'Confirm the exact ZIP with the user.'
}
New-Item -ItemType Directory -Path $Root | Out-Null
Expand-Archive -LiteralPath $ZipPath -DestinationPath $Root
```

### 校验文件 / Verify files

核验 `extension\manifest.json`、`extension\background.js`、`extension\content.js`、`extension\popup.html` 和其余运行文件。发行包可能多套一层目录，以下代码会定位真正的 `extension` 文件夹。必须只有一份，且所需文件非空。

```powershell
$Candidates = @(Get-ChildItem -LiteralPath $Root -Directory -Recurse -Filter 'extension' |
    Where-Object { $_.Name -eq 'extension' })
if ($Candidates.Count -ne 1) { throw 'Expected exactly one extension folder.' }
$ExtDir = $Candidates[0].FullName
$Required = @(
    'manifest.json', 'background.js', 'canvas-ping.js', 'content.js', 'content-main.js',
    'popup.html', 'popup.js', 'popup.css',
    'lib\diagnostics.js', 'lib\echo-parser.js', 'lib\frame.js',
    'lib\naming.js', 'lib\state.js', 'lib\sync-engine.js',
    'icons\16.png', 'icons\32.png', 'icons\48.png', 'icons\128.png'
)
foreach ($File in $Required) {
    $Path = Join-Path $ExtDir $File
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf) -or
        (Get-Item -LiteralPath $Path).Length -eq 0) {
        throw "Missing or empty extension file: $File"
    }
}
$Manifest = Get-Content -LiteralPath (Join-Path $ExtDir 'manifest.json') -Raw -Encoding UTF8 |
    ConvertFrom-Json
if ($Manifest.manifest_version -ne 3 -or $Manifest.version -ne '2.0.1' -or $Manifest.name -ne 'EchoVideo 字幕同步') {
    throw 'Unexpected extension manifest.'
}
```

只查浏览器程序文件的版本信息，不读浏览器个人资料。检查用户选中的浏览器即可。

```powershell
switch ($Browser) {
    'Edge' {
        $RelativeExe = 'Microsoft\Edge\Application\msedge.exe'
        $ExtensionsUrl = 'edge://extensions'
        $DownloadsUrl = 'edge://settings/downloads'
    }
    'Chrome' {
        $RelativeExe = 'Google\Chrome\Application\chrome.exe'
        $ExtensionsUrl = 'chrome://extensions'
        $DownloadsUrl = 'chrome://settings/downloads'
    }
    default { throw 'Select Edge or Chrome.' }
}
$BrowserExe = $null
$Bases = @($env:ProgramFiles, [Environment]::GetFolderPath('ProgramFilesX86'), $env:LOCALAPPDATA)
foreach ($Base in $Bases) {
    if (-not $Base) { continue }
    $Candidate = Join-Path $Base $RelativeExe
    if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
        $BrowserExe = $Candidate
        break
    }
}
if (-not $BrowserExe) { throw 'Browser not found in standard locations. Verify manually.' }
$Major = (Get-Item -LiteralPath $BrowserExe).VersionInfo.ProductMajorPart
if ($Major -lt 111) { throw 'Update the browser to version 111 or later before loading.' }
"Verified $Browser $Major and extension files."
```

未找到程序或电脑有多个版本时，请用户在**实际使用的浏览器**打开 `edge://settings/help` 或 `chrome://settings/help`，只确认主版本 ≥ 111。版本过低先由用户更新并重启。确认版本合格后，即使程序路径未知，也可手动打开第 2 步的网址。

## 2　复制路径，带用户完成加载 / Load unpacked

先告知用户下一步会替换剪贴板内容，请用户自行保存需要保留的东西。不要读取旧剪贴板。浏览器要求用户在扩展管理页确认加载，本流程不能静默注入未打包扩展。

```powershell
Set-Clipboard -Value $ExtDir
if ($BrowserExe) { Start-Process -FilePath $BrowserExe -ArgumentList $ExtensionsUrl }
```

若打开空白页或另一个账号窗口，让用户切到平时用 Canvas 的窗口，按 `Ctrl + L`，**手动输入** `edge://extensions` 或 `chrome://extensions` 并按回车。此时剪贴板中应当仍是文件夹路径。若被覆盖，重新执行 `Set-Clipboard -Value $ExtDir`。

**向用户一次只说一步。** 加载通常只需点 3 下鼠标，另加粘贴路径。

1. “打开开发人员模式（Developer mode）。Edge 看左侧或左下角，Chrome 看右上角。”
2. “点加载解压缩的扩展（Load unpacked）。在文件夹选择窗口按 `Alt + D`，接着按 `Ctrl + V` 粘贴路径，按回车进入 `extension`。”
3. “点选择文件夹（Select Folder）。看见‘EchoVideo 字幕同步’卡片并且开关已打开，就加载好了。”

等用户确认卡片出现，再打开下载设置页。不要抢走文件夹选择窗口的焦点。

```powershell
if ($BrowserExe) { Start-Process -FilePath $BrowserExe -ArgumentList $DownloadsUrl }
```

请用户核对下载位置并自行关闭以下“下载前询问保存位置”开关，以便静默保存。不要改动“位置 / Location”。关闭会影响该浏览器的所有下载，保留开启时每份字幕都可能要确认保存。

| 浏览器 | 未自动打开时在地址栏输入 | 建议关闭 |
| --- | --- | --- |
| Edge | `edge://settings/downloads` | 每次下载都询问我该做什么 / Ask me what to do with each download |
| Chrome | `chrome://settings/downloads` | 下载前询问每个文件的保存位置 / Ask where to save each file before downloading |

**Edge 第三方 Cookie 提示**　如果课程录像页空白或提示阻止第三方 Cookie，请用户点 **Load Class Recordings in a new window**，在新窗口自行处理授权。不要全局放开第三方 Cookie。仍受限时保持录像列表打开，再点“立即同步全部”。

## 3　首测只查落盘 / Verify downloads without reading captions

默认目录是 `%USERPROFILE%\Downloads\EchoTranscripts`。若用户改过下载位置，请用户通过“打开下载目录”确认位置，把 `$OutputDir` 换为其下的 `EchoTranscripts` 文件夹。**先记下已有文件数**，避免误把以前下载的字幕算作本次成功。

```powershell
$OutputDir = Join-Path $env:USERPROFILE 'Downloads\EchoTranscripts'
function Get-EchoVttMetadata {
    try {
        Get-ChildItem -LiteralPath $OutputDir -Recurse -File -Filter '*.vtt' -ErrorAction Stop |
            Select-Object -Property Length
    } catch [System.Management.Automation.ItemNotFoundException] {
        return
    }
}
$Before = @(Get-EchoVttMetadata)
```

让用户**自己**登录 ANU Canvas，打开或刷新 **Canvas 首页（Dashboard）**，确认扩展的“自动同步”已开启。v2.0.1 会在浏览器后台自动同步已勾选课程的 `.vtt` 字幕，无需逐门进入课程或点视频。若提示“需激活”，让用户在任意一门有录像的课里点一次 **Class Recordings**，自行处理登录或条款。不要代用户发起登录请求、检查或复制签名表单。等用户确认首页打开后执行下面一段。只用 `Get-ChildItem` 枚举字幕文件，不打开文件，不读取正文。

```powershell
Start-Sleep -Seconds 10
$After = @(Get-EchoVttMetadata)
$BeforeCount = @($Before | Where-Object { $_.Length -gt 0 }).Count
$AfterCount = @($After | Where-Object { $_.Length -gt 0 }).Count
[PSCustomObject]@{
    NonEmptyVttFiles = $AfterCount
    NetNewNonEmptyFiles = $AfterCount - $BeforeCount
}
```

- 数量增加且用户确认勾选课程的“已下载”增加，报告首测成功。只报告数量，不输出 `$Before`、`$After` 或完整文件路径。
- 没有新增时先看弹窗。如果正在同步，稍等再执行第二段。已有文件且没有新增可能是正常去重，不能据此宣称本次新下载成功。请用户核对课程勾选状态和折叠的“其他课程”。Canvas 课程列表不可用时扩展会参考 Echo 学期信息，或在无法区分时全选，尊重用户选择。
- 只看见“无字幕”时，该录像可能还在转写，约 6 小时后会复查。10 分钟内刷新 Canvas 不会重复扫描已发现的课程，自动巡检间隔约 4 小时。可请用户点一次“立即同步全部”或“一键补抓”。不要为验证安装擅自触发“重下本课”。

## 4　给桌面添加字幕入口 / NTFS Junction

Chrome / Edge 的[下载接口](https://developer.chrome.com/docs/extensions/reference/api/downloads#type-DownloadOptions)只接受相对下载目录的路径。本扩展写入其中的 `EchoTranscripts`，不能越界写到桌面。用普通用户权限在本机 NTFS 桌面创建[目录联接](https://learn.microsoft.com/en-us/windows/win32/fileio/hard-links-and-junctions#junctions)，指向第 3 步确认的真实字幕目录。先确认下载位置正确。如果还没有字幕，下面的命令会新建空的字幕目录，不改浏览器默认下载位置。

```powershell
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

请核对输出为 `Junction`。以上使用 Windows 的实际桌面路径，默认入口为 `%USERPROFILE%\Desktop\EchoTranscripts`。只在本机 NTFS 目录使用。若桌面或下载目录由云盘管理，先提醒用户检查同步范围，避免字幕被云盘上传。已有同名项时跳过，失败时不提权，仍可打开真实下载目录。

建好后请用户打开 `桌面\EchoTranscripts\<课程代码>\`，确认能看到持续更新的 `.vtt`。提醒用户两处指向同一份文件，在任一处删除字幕都会影响另一处。

## 5　异常排障和交付 / Troubleshooting

**下载浮窗去哪了？** v2.0.1 静默下载时 **0 下载气泡**。在浏览器支持且允许时，扩展通过 `downloads.ui` 权限和 [下载界面开关](https://developer.chrome.com/docs/extensions/reference/api/downloads#method-setUiOptions) 临时隐藏浮窗，整批保存完约 2 秒后尝试恢复。期间同一浏览器配置下所有窗口的手动下载也可能不弹提示，可按 `Ctrl + J` 查看记录。旧版浏览器不支持时仍正常下载。若仍弹出菜单，可在 Edge 的 `edge://settings/downloads` 关闭“下载开始时显示下载菜单 / Show downloads menu when a download starts”，或在 Chrome 的 `chrome://settings/downloads` 关闭“下载完成后显示下载内容 / Show downloads when they're done”。手动关闭会持续影响其他下载。请让用户自行决定是否关闭。

如果没有文件或显示“缺失/失败”，先请用户确认已启用自动同步、刷新过 Canvas 首页、已勾选目标课、下载位置正确且没有未处理的保存窗口。若仍失败，让用户点弹窗底部的**“复制诊断信息（已脱敏）”**，或点“下载报告”。

请用户自己在本机预览报告。提醒逐项确认没有姓名、学号、邮箱、登录凭据、完整私有链接、含用户名的路径或字幕正文。若发现任何一项就停止分享。不要读取用户剪贴板或要求粘贴整份原始报告。可以让用户只告诉你 `errors`、`errorCounts` 或 `requests[].errorCode` 中的错误码。核对后，由用户自行决定是否把确认安全的脱敏报告发回开发者。

| 优先排查项 | 本版报告实际错误码 | 给用户的下一步 |
| --- | --- | --- |
| `MEDIA_REDIRECT` | `MEDIA_REDIRECT` | 单节字幕或播放页发生跳转。回课程录像列表确认能正常访问，尝试一次补抓。仍失败时保留诊断码，不追踪跳转地址。 |
| `AUTH_REQUIRED` | `CANVAS_LOGIN`、`AUTH_401`、`LOGIN_REDIRECT` | 请用户自行登录 Canvas，刷新首页。 |
| 需要激活 | `LTI_NEEDS_INTERACTION` | 请用户点一次任意课程的 Class Recordings，自行处理条款。不要反复发起握手，不索要 verifier 或签名。 |
| 选课发现失败 | `ENROLLMENTS_FAILED` | 请用户打开目标课的 Class Recordings 列表并保持打开，用页面兜底同步。 |
| `RATE_LIMITED` | `RATE_LIMIT`，服务端错误为 `SERVER_ERROR` | 同站点已冷却，按弹窗时间等待。不要连续刷新或反复补抓。 |
| `SAVEAS_BLOCKED` | `SAVEAS_BLOCKED` | 请用户检查下载询问、保存位置、磁盘空间和目录权限。若是 `USER_CANCELED`，处理好保存设置后点“一键补抓”。 |

最后简短交付文件校验结果、浏览器和主版本、用户是否确认加载、桌面联接是否创建，以及首测新增的非空字幕数量或明确的待办。只完成解压时要明确说“已解压，等待你在浏览器确认加载”。不承诺所有课程都有字幕。

## 与 Canvas-KB 的目录约定

本扩展是可替换的 Echo360 字幕采集器，输出 UTF-8 编码的 `WEBVTT` 文件。
标准路径为 `EchoTranscripts/<COURSE_CODE>/W<WW>_<YYYY-MM-DD>_<TITLE>.vtt`。
Canvas-KB 只需读取本地 `EchoTranscripts` 目录，桌面联接和真实下载目录任选其一，避免重复导入。
非 Echo360 学校可以换用其他采集器，或按相同格式和目录结构手动放入字幕。
