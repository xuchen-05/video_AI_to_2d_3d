# Checks the tools required by the local Windows workbench, without installing anything.
$ErrorActionPreference = 'Stop'

try {
    $node = Get-Command node.exe
    $version = & $node.Source --version
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) {
        throw 'Node.js 22 or newer is required.'
    }

    $ffmpeg = Get-Command ffmpeg.exe
    $encoders = & $ffmpeg.Source -hide_banner -encoders
    if ($LASTEXITCODE -ne 0 -or -not ($encoders -match '\blibx264\b') -or -not ($encoders -match '\baac\b')) {
        throw 'FFmpeg requires libx264 and AAC encoders.'
    }
    $ffprobe = Get-Command ffprobe.exe
    & $ffprobe.Source -version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'FFprobe could not run.' }

    Add-Type -AssemblyName System.Speech
    $speech = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try {
        $english = $speech.GetInstalledVoices() | Where-Object {
            $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en'
        } | Select-Object -First 1
        if (-not $english) { throw 'Enable a Windows desktop English text-to-speech voice.' }
    } finally {
        $speech.Dispose()
    }

    $modelSettings = @(
        'YOUTUBE_AI_API_URL'
        'YOUTUBE_AI_API_KEY'
        'YOUTUBE_AI_MODEL'
    )
    $setCount = @($modelSettings | Where-Object {
        -not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($_, 'Process'))
    }).Count
    if ($setCount -eq 0) {
        Write-Output 'Optional AI narration drafting: not configured.'
    } elseif ($setCount -ne $modelSettings.Count) {
        Write-Warning 'AI configuration is partial. Check YOUTUBE_AI_API_URL, YOUTUBE_AI_API_KEY and YOUTUBE_AI_MODEL.'
    } else {
        Write-Output 'Optional AI settings are present. Provider connectivity was not checked.'
    }

    Write-Output "Windows preflight passed ($version; FFmpeg, FFprobe and English TTS available)."
} catch {
    [Console]::Error.WriteLine("Windows preflight failed: $($_.Exception.Message)")
    exit 1
}
