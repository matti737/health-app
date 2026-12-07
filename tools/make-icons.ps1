# Draws the app icons (white heart on green) into icons/. Run once; re-run if the design changes.
# Usage: powershell -ExecutionPolicy Bypass -File tools\make-icons.ps1
Add-Type -AssemblyName System.Drawing
$out = Join-Path (Split-Path -Parent $PSScriptRoot) 'icons'
New-Item -ItemType Directory -Force $out | Out-Null

function New-Icon([int]$size, [double]$heartScale, [bool]$rounded, [string]$file) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $green = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(47, 143, 78))
  if ($rounded) {
    $r = $size * 0.22; $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $p.AddArc(0, 0, 2*$r, 2*$r, 180, 90); $p.AddArc($size-2*$r, 0, 2*$r, 2*$r, 270, 90)
    $p.AddArc($size-2*$r, $size-2*$r, 2*$r, 2*$r, 0, 90); $p.AddArc(0, $size-2*$r, 2*$r, 2*$r, 90, 90)
    $p.CloseFigure(); $g.FillPath($green, $p)
  } else { $g.FillRectangle($green, 0, 0, $size, $size) }

  # Heart drawn on a 100x100 grid, scaled and centred.
  $s = $size * $heartScale / 100; $o = ($size - 100 * $s) / 2
  function P([double]$x, [double]$y) { New-Object System.Drawing.PointF ([float]($o + $x * $s)), ([float]($o + ($y + 4) * $s)) }
  $h = New-Object System.Drawing.Drawing2D.GraphicsPath
  $h.AddBezier((P 50 88), (P 20 65), (P 5 48), (P 5 30))
  $h.AddBezier((P 5 30), (P 5 15), (P 17 5), (P 30 5))
  $h.AddBezier((P 30 5), (P 40 5), (P 47 11), (P 50 18))
  $h.AddBezier((P 50 18), (P 53 11), (P 60 5), (P 70 5))
  $h.AddBezier((P 70 5), (P 83 5), (P 95 15), (P 95 30))
  $h.AddBezier((P 95 30), (P 95 48), (P 80 65), (P 50 88))
  $h.CloseFigure()
  $g.FillPath([System.Drawing.Brushes]::White, $h)

  # Pulse line across the heart
  $pen = New-Object System.Drawing.Pen ($green), ([float]($size * $heartScale * 0.055))
  $pen.LineJoin = 'Round'; $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
  $g.DrawLines($pen, [System.Drawing.PointF[]]@((P 18 44), (P 38 44), (P 45 30), (P 55 60), (P 62 44), (P 82 44)))

  $bmp.Save((Join-Path $out $file), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

New-Icon 192 0.62 $true  'icon-192.png'
New-Icon 512 0.62 $true  'icon-512.png'
New-Icon 512 0.50 $false 'maskable-512.png'   # full-bleed, heart inside the maskable safe zone
Write-Host "Icons written to $out"
