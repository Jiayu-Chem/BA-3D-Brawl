param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Invoke-ProjectGit {
    & git.exe @args
    if ($LASTEXITCODE -ne 0) { throw "Git 操作失败，请查看上方提示。" }
}

function Show-Version($label, $revision) {
    $stamp = Invoke-ProjectGit show -s --format=%ct $revision
    $time = [DateTimeOffset]::FromUnixTimeSeconds([long]$stamp).ToLocalTime()
    Write-Host ("{0}  {1:yyyy-MM-dd HH:mm:ss zzz}  {2}" -f $label, $time, $revision.Substring(0, 8))
}

function Test-Ancestor($older, $newer) {
    & git.exe merge-base --is-ancestor $older $newer
    if ($LASTEXITCODE -gt 1) { throw '无法比较提交历史。' }
    return $LASTEXITCODE -eq 0
}

try {
    if (!(Test-Path -LiteralPath '.git')) {
        throw '当前目录没有 Git 记录。ZIP 用户请按 README.md 的说明克隆仓库。'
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

    $server = Join-Path $PSScriptRoot 'server.exe'
    if (Get-Process -Name server -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $server }) {
        throw '请关闭本游戏的服务窗口，再运行更新。'
    }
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
