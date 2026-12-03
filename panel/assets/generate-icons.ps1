$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing

$assetsDir = $PSScriptRoot
$panelDir = Split-Path -Parent $assetsDir
$rootDir = Split-Path -Parent $panelDir
$publicDir = Join-Path $rootDir "web\public"

function New-McpEpomakerBitmap {
  param([int]$Size)

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $s = $Size / 32.0
  $frameW = [Math]::Max(1.3, 1.8 * $s)
  $letterW = [Math]::Max(1.35, 1.9 * $s)

  $grayFramePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 228, 228, 231), $frameW)
  $grayFramePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Square
  $grayFramePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Square
  $grayFramePen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Miter

  $grayLetterPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 228, 228, 231), $letterW)
  $grayLetterPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Square
  $grayLetterPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Square
  $grayLetterPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Miter

  $orangePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 249, 115, 22), $letterW)
  $orangePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Square
  $orangePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Square
  $orangePen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Miter

  # 1. Sharp 90-degree Epomaker outer square frame with top sigil break & bottom P-stem break
  # Top-left -> Left wall -> Bottom-left (stops before P stem)
  $leftFrame = New-Object System.Drawing.Drawing2D.GraphicsPath
  $leftFrame.AddLine(12.2 * $s, 2.4 * $s, 2.4 * $s, 2.4 * $s)
  $leftFrame.AddLine(2.4 * $s, 2.4 * $s, 2.4 * $s, 29.6 * $s)
  $leftFrame.AddLine(2.4 * $s, 29.6 * $s, 19.2 * $s, 29.6 * $s)
  $g.DrawPath($grayFramePen, $leftFrame)

  # Top-right -> Right wall -> Bottom-right (after P stem gap)
  $rightFrame = New-Object System.Drawing.Drawing2D.GraphicsPath
  $rightFrame.AddLine(19.8 * $s, 2.4 * $s, 29.6 * $s, 2.4 * $s)
  $rightFrame.AddLine(29.6 * $s, 2.4 * $s, 29.6 * $s, 29.6 * $s)
  $rightFrame.AddLine(29.6 * $s, 29.6 * $s, 25.4 * $s, 29.6 * $s)
  $g.DrawPath($grayFramePen, $rightFrame)

  # 2. Subtle sigil V-notch centered in the top border (warm orange)
  $sigilNotch = New-Object System.Drawing.Drawing2D.GraphicsPath
  $sigilNotch.AddLine(13.4 * $s, 2.4 * $s, 16.0 * $s, 5.8 * $s)
  $sigilNotch.AddLine(16.0 * $s, 5.8 * $s, 18.6 * $s, 2.4 * $s)
  $g.DrawPath($orangePen, $sigilNotch)

  # 3. Geometric "M" (light gray) with sharp central sigil V-dip
  $mPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $mPath.AddLine(5.8 * $s, 22.8 * $s, 5.8 * $s, 9.4 * $s)
  $mPath.AddLine(5.8 * $s, 9.4 * $s, 9.2 * $s, 16.6 * $s)
  $mPath.AddLine(9.2 * $s, 16.6 * $s, 12.6 * $s, 9.4 * $s)
  $mPath.AddLine(12.6 * $s, 9.4 * $s, 12.6 * $s, 22.8 * $s)
  $g.DrawPath($grayLetterPen, $mPath)

  # 4. Geometric "C" (warm orange centerpiece)
  $cPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $cPath.AddLine(19.6 * $s, 9.4 * $s, 15.6 * $s, 9.4 * $s)
  $cPath.AddLine(15.6 * $s, 9.4 * $s, 15.6 * $s, 22.8 * $s)
  $cPath.AddLine(15.6 * $s, 22.8 * $s, 19.6 * $s, 22.8 * $s)
  $g.DrawPath($orangePen, $cPath)

  # 5. Geometric "P" (light gray) whose stem drops cleanly through the Epomaker bottom gap
  $pStem = New-Object System.Drawing.Drawing2D.GraphicsPath
  $pStem.AddLine(22.4 * $s, 29.6 * $s, 22.4 * $s, 9.4 * $s)
  $pStem.AddLine(22.4 * $s, 9.4 * $s, 26.4 * $s, 9.4 * $s)
  $pStem.AddLine(26.4 * $s, 9.4 * $s, 26.4 * $s, 16.2 * $s)
  $pStem.AddLine(26.4 * $s, 16.2 * $s, 22.4 * $s, 16.2 * $s)
  $g.DrawPath($grayLetterPen, $pStem)

  $pStem.Dispose()
  $cPath.Dispose()
  $mPath.Dispose()
  $sigilNotch.Dispose()
  $rightFrame.Dispose()
  $leftFrame.Dispose()
  $orangePen.Dispose()
  $grayLetterPen.Dispose()
  $grayFramePen.Dispose()
  $g.Dispose()

  return $bmp
}

function Write-MultiSizeIco {
  param(
    [string]$OutPath,
    [int[]]$Sizes = @(16, 24, 32, 48, 256)
  )
  $frames = New-Object System.Collections.Generic.List[byte[]]
  foreach ($sz in $Sizes) {
    $bmp = New-McpEpomakerBitmap -Size $sz
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $frames.Add($ms.ToArray())
    $ms.Dispose()
    $bmp.Dispose()
  }

  $fs = New-Object System.IO.FileStream($OutPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
  $bw = New-Object System.IO.BinaryWriter($fs)
  $bw.Write([uint16]0)
  $bw.Write([uint16]1)
  $bw.Write([uint16]$Sizes.Count)

  $offset = 6 + (16 * $Sizes.Count)
  for ($i = 0; $i -lt $Sizes.Count; $i++) {
    $sz = $Sizes[$i]
    $png = $frames[$i]
    $dimByte = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
    $bw.Write($dimByte)
    $bw.Write($dimByte)
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([uint16]1)
    $bw.Write([uint16]32)
    $bw.Write([uint32]$png.Length)
    $bw.Write([uint32]$offset)
    $offset += $png.Length
  }

  foreach ($png in $frames) {
    $bw.Write($png)
  }

  $bw.Dispose()
  $fs.Dispose()
}

$bmp32 = New-McpEpomakerBitmap -Size 32
$bmp32.Save((Join-Path $publicDir "icon-32.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp32.Dispose()

$bmp192 = New-McpEpomakerBitmap -Size 192
$bmp192.Save((Join-Path $publicDir "icon-192.png"), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp192.Dispose()

Write-MultiSizeIco -OutPath (Join-Path $assetsDir "pc-operator.ico")
Write-Output "Epomaker MCP square icons generated successfully."
