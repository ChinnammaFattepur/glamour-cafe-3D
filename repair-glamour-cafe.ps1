$ErrorActionPreference = 'Stop'
$BaseUrl = 'https://caffe-ag2i.vercel.app'
$Root = (Get-Location).Path
$HtmlPath = Join-Path $Root 'index.html'

if (-not (Test-Path $HtmlPath)) {
    Write-Host 'ERROR: index.html was not found.' -ForegroundColor Red
    Write-Host 'Open PowerShell inside the extracted caffe-ag2i.vercel.app folder (the folder that directly contains index.html).'
    exit 1
}

function Get-LocalTarget([string]$ResourcePath) {
    $cleanPath = ($ResourcePath -split '\?')[0].TrimStart('/')
    $cleanPath = $cleanPath.Replace('/', [IO.Path]::DirectorySeparatorChar)
    return Join-Path $Root $cleanPath
}

function Download-Resource([string]$ResourcePath) {
    if ([string]::IsNullOrWhiteSpace($ResourcePath)) { return $false }
    $target = Get-LocalTarget $ResourcePath
    $directory = Split-Path $target -Parent
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
    try {
        Invoke-WebRequest -Uri ($BaseUrl + $ResourcePath) -OutFile $target -UseBasicParsing
        Write-Host "Downloaded $ResourcePath" -ForegroundColor Green
        return $true
    } catch {
        Write-Host "Could not download $ResourcePath : $($_.Exception.Message)" -ForegroundColor Yellow
        return $false
    }
}

$html = Get-Content -LiteralPath $HtmlPath -Raw
$resourcePaths = New-Object 'System.Collections.Generic.HashSet[string]'

# Collect Next.js scripts, CSS, fonts and other static resources referenced by the HTML.
foreach ($match in [regex]::Matches($html, '(?:src|href)=["''](?<url>/ _next/[^"'']+|/_next/[^"'']+)["'']')) {
    $u = $match.Groups['url'].Value -replace '^/ _next/', '/_next/'
    if ($u -match '^/_next/static/') { [void]$resourcePaths.Add($u) }
}

# Include the missing chunk reported by the browser console, in case it is not present in the extracted ZIP.
[void]$resourcePaths.Add('/_next/static/chunks/0cz1d0mv5g_q7.js')

# Download all HTML-referenced Next static files first.
foreach ($u in $resourcePaths) { [void](Download-Resource $u) }

# CSS files may reference font files and background assets; download those too.
$cssFiles = Get-ChildItem -LiteralPath (Join-Path $Root '_next/static') -Recurse -File -Filter '*.css' -ErrorAction SilentlyContinue
foreach ($cssFile in $cssFiles) {
    $css = Get-Content -LiteralPath $cssFile.FullName -Raw
    foreach ($m in [regex]::Matches($css, 'url\(["'']?(?<url>/ _next/[^)"'']+|/_next/[^)"'']+)["'']?\)')) {
        $u = $m.Groups['url'].Value.Trim() -replace '^/ _next/', '/_next/'
        if ($u -match '^/_next/static/') { [void](Download-Resource $u) }
    }
}

# The Next image optimizer is a server endpoint. Keep it pointed at the live deployment
# so images still render while the rest of the page is served locally.
$html = $html.Replace('/_next/image?', ($BaseUrl + '/_next/image?'))
Set-Content -LiteralPath $HtmlPath -Value $html -Encoding UTF8

Write-Host ''
Write-Host 'Resource refresh finished.' -ForegroundColor Cyan
Write-Host 'Next: open this same folder in VS Code and run Live Server on index.html.' -ForegroundColor Cyan
Write-Host 'Note: optimized images still load from the live Vercel site; the local browser needs internet access for those images.' -ForegroundColor Yellow
