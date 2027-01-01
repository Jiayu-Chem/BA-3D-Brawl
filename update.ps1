param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Invoke-ProjectGit {
    & git.exe @args
    if ($LASTEXITCODE -ne 0) { throw "Git 操作失败，请查看上方提示。" }
}

function Show-Version($label, $revision) {
    $stamp = Invoke-ProjectGit show -s --format=%ct $revision
    Write-Version $label $revision $stamp
}

function Write-Version($label, $revision, $stamp) {
    $time = [DateTimeOffset]::FromUnixTimeSeconds([long]$stamp).ToLocalTime()
    Write-Host ("{0}  {1:yyyy-MM-dd HH:mm:ss zzz}  {2}" -f $label, $time, $revision.Substring(0, 8))
}

function Test-Ancestor($older, $newer) {
    & git.exe merge-base --is-ancestor $older $newer
    if ($LASTEXITCODE -gt 1) { throw '无法比较提交历史。' }
    return $LASTEXITCODE -eq 0
}

function Assert-GameClosed {
    $server = Join-Path $PSScriptRoot 'server.exe'
    if (Get-Process -Name server -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $server }) {
        throw '请关闭本游戏的服务窗口，再运行更新。'
    }
}

# Match GitHub's blob IDs, including the Git object header.
function Get-BlobId($file) {
    $stream = [IO.File]::OpenRead($file)
    $hash = [Security.Cryptography.SHA1]::Create()
    try {
        $header = [Text.Encoding]::ASCII.GetBytes("blob $($stream.Length)`0")
        [void]$hash.TransformBlock($header, 0, $header.Length, $header, 0)
        $buffer = New-Object byte[] 65536
        while (($n = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
            [void]$hash.TransformBlock($buffer, 0, $n, $buffer, 0)
        }
        [void]$hash.TransformFinalBlock($buffer, 0, 0)
        return [BitConverter]::ToString($hash.Hash).Replace('-', '').ToLowerInvariant()
    } finally {
        $hash.Dispose()
        $stream.Dispose()
    }
}

function Get-ProjectTree($revision) {
    $result = Invoke-RestMethod "$api/git/trees/${revision}?recursive=1" -TimeoutSec 30
    if ($result.truncated) { throw 'GitHub 文件清单不完整。' }
    $files = @{}
    foreach ($item in $result.tree) {
        if ($item.type -eq 'tree') { continue }
        $name = $item.path
        if ($item.mode -notin '100644','100755' -or $name -match '(^|/)($|/|\.git(/|$)|\.update-backups(/|$))|[ .](/|$)|[\\:*?"<>|\x00-\x1f]' -or $files.ContainsKey($name)) {
            throw "不支持的仓库路径：$name"
        }
        if ($name -ne 'zip-version.txt') { $files[$name] = $item.sha }
    }
    foreach ($required in 'demo.cmd','server.exe','web/demo.html') {
        if (!$files.ContainsKey($required)) { throw "清单缺少 $required" }
    }
    return $files
}

function Get-GamePath($name) {
    $path = $PSScriptRoot
    foreach ($part in $name.Split('/')) {
        $path = Join-Path $path $part
        if ((Test-Path -LiteralPath $path) -and ((Get-Item -Force -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "发现链接，已停止：$path"
        }
    }
    if ([IO.Directory]::Exists($path)) { throw "文件路径被目录占用：$path" }
    return $path
}

function Update-ZipGame {
    if (!(Test-Path -LiteralPath 'demo.cmd') -or !(Test-Path -LiteralPath 'web/demo.html')) {
        throw '请先完整解压游戏，再运行更新。'
    }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = 'SilentlyContinue'
    $repo = 'Jiayu-Chem/BA-3D-Brawl'
    $api = "https://api.github.com/repos/$repo"
    Write-Host 'ZIP 版正在检查 GitHub main 分支…'
    $head = Invoke-RestMethod "$api/commits/main" -TimeoutSec 30
    $target = $head.sha
    if ($target -notmatch '^[0-9a-f]{40}$') { throw 'GitHub 未返回有效版本。' }
    $stamp = ([DateTimeOffset]$head.commit.committer.date).ToUnixTimeSeconds()
    $marker = Get-GamePath 'zip-version.txt'
    $previous = $null
    if ([IO.File]::Exists($marker) -and [IO.File]::ReadAllText($marker).Trim() -match '^([0-9a-f]{40}) (\d+)$') {
        $previous = $Matches[1]
        Write-Version '本地  ' $previous $Matches[2]
    } else {
        Write-Host '本地没有版本记录，将逐个核对文件。'
    }
    Write-Version 'GitHub' $target $stamp
    if ($previous -eq $target) { Write-Host '已经是最新版本。'; return }
    $old = @{}
    if ($previous) {
        $comparison = Invoke-RestMethod "$api/compare/$previous...$target" -TimeoutSec 30
        if ($comparison.status -ne 'ahead') { throw '远端并未领先本地或版本已分叉，已停止。' }
        $old = Get-ProjectTree $previous
    }
    $new = Get-ProjectTree $target
    if (!$new['update.ps1'] -or !$new['update.cmd']) { throw '远端缺少更新程序。' }
    $original = @{}
    if ([IO.File]::Exists($marker)) { $original['zip-version.txt'] = Get-BlobId $marker }
    $changes = @()
    foreach ($name in (@($new.Keys) + @($old.Keys) | Sort-Object -Unique)) {
        $file = Get-GamePath $name
        $id = if ([IO.File]::Exists($file)) { Get-BlobId $file }
        if ($id -eq $new[$name]) { continue }
        if ($id -and $id -ne $old[$name]) {
            if ($name -eq 'training-settings.json' -or !$new[$name]) {
                Write-Host "保留本地文件 $name"
                continue
            }
            if ($previous) { throw "$name 存在本地修改，请先备份并处理后再更新。" }
        }
        $original[$name] = $id
        $changes += $name
    }
    Write-Host "需要更新 $($changes.Count) 个文件。"
    if ($CheckOnly) { return }
    Assert-GameClosed
    if (!$changes.Count -and !$previous) {
        [IO.File]::WriteAllText($marker, "$target $stamp")
        Write-Host '已经是最新版本，已保存版本记录。'
        return
    }
    $work = Get-GamePath ('.update-backups/' + [guid]::NewGuid().ToString('N'))
    $stage = Join-Path $work 'new'
    $backup = Join-Path $work 'old'
    [void][IO.Directory]::CreateDirectory($stage)
    foreach ($name in $changes) {
        if (!$new[$name]) { continue }
        Write-Host "下载 $name"
        $dest = Join-Path $stage $name
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest))
        $escaped = ($name.Split('/') | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/'
        Invoke-WebRequest "https://raw.githubusercontent.com/$repo/$target/$escaped" -UseBasicParsing -OutFile $dest -TimeoutSec 120
        if ((Get-BlobId $dest) -ne $new[$name]) { throw "文件校验失败：$name" }
    }
    [IO.File]::WriteAllText((Join-Path $stage 'zip-version.txt'), "$target $stamp")
    Assert-GameClosed
    $done = @()
    try {
        foreach ($name in ($changes + 'zip-version.txt')) {
            $file = Get-GamePath $name
            $saved = Join-Path $backup $name
            $source = Join-Path $stage $name
            $current = if ([IO.File]::Exists($file)) { Get-BlobId $file }
            if ($current -ne $original[$name]) { throw "更新期间文件发生变化：$name" }
            if ([IO.File]::Exists($file)) {
                [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($saved))
                [IO.File]::Move($file, $saved)
            }
            $done = @($name) + $done
            if ([IO.File]::Exists($source)) {
                [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
                [IO.File]::Move($source, $file)
            }
        }
    } catch {
        Write-Host "更新失败，正在还原。备份目录：$backup"
        foreach ($name in $done) {
            $file = Join-Path $PSScriptRoot $name
            $saved = Join-Path $backup $name
            if ([IO.File]::Exists($file)) { [IO.File]::Move($file, (Join-Path $stage $name)) }
            if ([IO.File]::Exists($saved)) { [IO.File]::Move($saved, $file) }
        }
        throw
    }
    if ([IO.Directory]::Exists($backup)) { Write-Host "旧文件已备份到 $backup" }
    Write-Host '更新成功。请双击 demo.cmd 启动游戏。'
}

try {
    if (!(Test-Path -LiteralPath '.git')) {
        Update-ZipGame
        exit 0
    }
    if (!(Get-Command git.exe -ErrorAction SilentlyContinue)) {
        throw '请先安装 Git for Windows，再重新打开更新程序。'
    }
    $url = Invoke-ProjectGit remote get-url origin
    if ($url -notmatch '^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)Jiayu-Chem/BA-3D-Brawl(\.git)?/?$') {
        throw 'origin 未指向 GitHub 上的 Jiayu-Chem/BA-3D-Brawl，已停止。'
    }
    if ((Invoke-ProjectGit branch --show-current) -ne 'main') {
        throw '请先切换到 main 分支。'
    }
    Write-Host '正在检查 GitHub main 分支…'
    Invoke-ProjectGit fetch --no-tags origin '+refs/heads/main:refs/remotes/origin/main'
    $localCommit = Invoke-ProjectGit rev-parse HEAD
    $remoteCommit = Invoke-ProjectGit rev-parse refs/remotes/origin/main
    Show-Version '本地  ' $localCommit
    Show-Version 'GitHub' $remoteCommit
    if ($localCommit -eq $remoteCommit) {
        Write-Host '已经是最新版本。'
        exit 0
    }
    if (Test-Ancestor $remoteCommit $localCommit) {
        Write-Host '本地领先 GitHub，保留本地版本。'
        exit 0
    }
    if (!(Test-Ancestor $localCommit $remoteCommit)) {
        throw '提交历史已分叉或不完整，请手动检查。'
    }
    $count = Invoke-ProjectGit rev-list --count "$localCommit..$remoteCommit"
    Write-Host "发现 $count 个新提交。"
    if ($CheckOnly) { exit 0 }

    Assert-GameClosed
    $changes = Invoke-ProjectGit status --porcelain --untracked-files=no
    if ($changes) {
        $changes | Out-Host
        throw '以上文件有本地修改，请先备份并处理改动，再运行更新。'
    }
    Invoke-ProjectGit merge --ff-only --no-overwrite-ignore $remoteCommit
    if ((Invoke-ProjectGit rev-parse HEAD) -ne $remoteCommit) { throw '更新后版本校验失败。' }
    Write-Host '更新成功。请双击 demo.cmd 启动游戏。'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
