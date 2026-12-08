# Word file -> one PNG per page, for the presentation stills (2026-12-03). Needs Microsoft Word (COM) and the AITasker
# tool pdf-to-images.js; used only by `npm run media:presentation` on Robert's PC, never by the app or CI.
param(
  [Parameter(Mandatory = $true)][string]$Docx,
  [Parameter(Mandatory = $true)][string]$OutDir
)
$ErrorActionPreference = 'Stop'
$tool = 'C:\Users\dd-00-kovrob1\Downloads\AITasker\tools\pdf-to-images.js'
if (-not (Test-Path -LiteralPath $tool)) { throw "pdf-to-images.js not found: $tool" }
$pdf = Join-Path $OutDir (([IO.Path]::GetFileNameWithoutExtension($Docx)) + '.pdf')
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Open((Resolve-Path -LiteralPath $Docx).Path, $false, $true)
  # [string]: a path from Join-Path reaches COM wrapped as a PSObject and Word then waits forever (2026-12-08).
  try { $doc.ExportAsFixedFormat([string]$pdf, 17) } finally { $doc.Close($false) }
} finally {
  $word.Quit()
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}
& node $tool $pdf $OutDir
if ($LASTEXITCODE -ne 0) { throw "pdf-to-images.js failed ($LASTEXITCODE)" }
Remove-Item -LiteralPath $pdf -Force
