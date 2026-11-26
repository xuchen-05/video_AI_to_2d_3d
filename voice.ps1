param([Parameter(Mandatory=$true)][string]$Directory)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$scenes = Get-Content -LiteralPath (Join-Path $Directory 'scenes.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $english = $voice.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1
    if (-not $english) { throw 'Install an English Windows text-to-speech voice before exporting.' }
    $voice.SelectVoice($english.VoiceInfo.Name)
    for ($i = 0; $i -lt $scenes.Count; $i++) {
        $voice.SetOutputToWaveFile((Join-Path $Directory "voice-$i.wav"))
        $voice.Speak([string]$scenes[$i].text)
        $voice.SetOutputToNull()
    }
} finally {
    $voice.Dispose()
}
