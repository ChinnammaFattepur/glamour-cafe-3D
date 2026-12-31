$ErrorActionPreference = 'Continue'
$BaseUrl = 'https://caffe-ag2i.vercel.app'
$HtmlPath = Join-Path (Get-Location) 'index.html'

if (!(Test-Path $HtmlPath)) {
    Write-Host 'ERROR: index.html was not found. Run this script from the folder that contains index.html.' -ForegroundColor Red
    exit 1
}

$backup = "$HtmlPath.before-image-fix.bak"
if (!(Test-Path $backup)) {
    Copy-Item $HtmlPath $backup
    Write-Host "Backup created: $backup" -ForegroundColor Green
}

$html = Get-Content -LiteralPath $HtmlPath -Raw
$pattern = '/_next/image\?url=([^&"''\s]+)(?:&amp;|&)w=\d+(?:(?:&amp;|&)q=\d+)?'
$matches = [regex]::Matches($html, $pattern)
$map = @{}

foreach ($m in $matches) {
    $encodedSource = $m.Groups[1].Value
    $source = [System.Uri]::UnescapeDataString($encodedSource)
    $map[$m.Value] = $source
}

if ($map.Count -eq 0) {
    Write-Host 'No Next.js image optimizer URLs were found in index.html.' -ForegroundColor Yellow
    exit 0
}

Write-Host "Found $($map.Count) distinct optimized image URL variants." -ForegroundColor Cyan

# Download local images referenced by the original Next.js image URLs.
$localSources = @($map.Values | Where-Object { $_.StartsWith('/') } | Sort-Object -Unique)
foreach ($source in $localSources) {
    $relative = $source.TrimStart('/')
    $destination = Join-Path (Get-Location) ($relative -replace '/', [IO.Path]::DirectorySeparatorChar)
    $directory = Split-Path -Parent $destination
    if (!(Test-Path $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }

    if (!(Test-Path $destination)) {
        try {
            Invoke-WebRequest -Uri ($BaseUrl + $source) -OutFile $destination -UseBasicParsing -TimeoutSec 45
            Write-Host "Downloaded image: $source" -ForegroundColor Green
        }
        catch {
            Write-Host "Could not download: $source -- $($_.Exception.Message)" -ForegroundColor Yellow
        }
    }
}

# Replace every optimizer URL in the static HTML with its original source URL.
foreach ($key in $map.Keys) {
    $replacement = $map[$key]
    $html = $html.Replace($key, $replacement)
}

Set-Content -LiteralPath $HtmlPath -Value $html -Encoding UTF8
Write-Host ''
Write-Host 'Image URL rewrite completed.' -ForegroundColor Green
Write-Host 'Refresh the Live Server page with Ctrl + Shift + R.' -ForegroundColor Cyan
Write-Host 'If some images remain missing, send the new Console and Network errors.' -ForegroundColor Cyan
