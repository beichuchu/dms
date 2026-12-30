[Console]::OutputEncoding=[Text.Encoding]::UTF8
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$null=[Windows.Media.SpeechSynthesis.SpeechSynthesisStream,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$synth=New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$voice=[Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object {$_.Language -eq 'zh-CN' -and $_.DisplayName -match 'Huihui'} | Select-Object -First 1
if(!$voice){throw 'local zh-CN Huihui missing'}
$synth.Voice=$voice
$async=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {$_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetGenericArguments().Length -eq 1 -and $_.GetParameters().Length -eq 1} | Select-Object -First 1
$method=$async.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
$root=Join-Path $PSScriptRoot 'alerts'
New-Item -Path $root -ItemType Directory -Force | Out-Null
$items=@(
@{Id='blink'; Normal='请注意，眨眼异常。'; High='高风险警告，眨眼异常。'},
@{Id='slow-blink'; Normal='请注意，慢眨眼。'; High='高风险警告，慢眨眼。'},
@{Id='closed-eyes'; Normal='请注意，持续闭眼。'; High='高风险警告，持续闭眼。'},
@{Id='yawn'; Normal='请注意，哈欠。'; High='高风险警告，哈欠。'},
@{Id='head-down'; Normal='请注意，低头。'; High='高风险警告，低头。'},
@{Id='head-up'; Normal='请注意，仰头。'; High='高风险警告，仰头。'},
@{Id='head-turn'; Normal='请注意，持续转头。'; High='高风险警告，持续转头。'},
@{Id='gaze-away'; Normal='请注意，视线离开前方。'; High='高风险警告，视线离开前方。'},
@{Id='phone-held'; Normal='请注意，手持电话。'; High='高风险警告，手持电话。'},
@{Id='phone'; Normal='请注意，手机使用。'; High='高风险警告，手机使用。'},
@{Id='smoke'; Normal='请注意，吸烟。'; High='高风险警告，吸烟。'},
@{Id='drink'; Normal='请注意，喝水。'; High='高风险警告，喝水。'},
@{Id='hands-off'; Normal='请注意，双手离开方向盘。'; High='高风险警告，双手离开方向盘。'},
@{Id='camera-full'; Normal='请注意，摄像头完全遮挡。'; High='高风险警告，摄像头完全遮挡。'},
@{Id='camera-partial'; Normal='请注意，摄像头部分遮挡。'; High='高风险警告，摄像头部分遮挡。'},
@{Id='face-out'; Normal='请注意，人脸离开摄像头。'; High='高风险警告，人脸离开摄像头。'},
@{Id='face-covered'; Normal='请注意，人脸被遮挡。'; High='高风险警告，人脸被遮挡。'},
@{Id='face-unavailable'; Normal='请注意，人脸监测不可用。'; High='高风险警告，人脸监测不可用。'},
@{Id='hair'; Normal='请注意，头发遮挡眼睛。'; High='高风险警告，头发遮挡眼睛。'},
@{Id='eye-covered'; Normal='请注意，眼部被遮挡。'; High='高风险警告，眼部被遮挡。'},
@{Id='belt'; Normal='请注意，请检查安全带。'; High='高风险警告，请检查安全带。'},
@{Id='fatigue'; Normal='请注意，疲劳驾驶风险。'; High='高风险警告，疲劳驾驶风险。'},
@{Id='generic'; Normal='请注意，驾驶风险。'; High='高风险警告，驾驶风险。'}
)
foreach($item in $items){
 foreach($level in @('Normal','High')){
  $clip=Join-Path $root ($item.Id+'-'+$level.ToLower()+'.wav')
  $task=$method.Invoke($null,@($synth.SynthesizeTextToStreamAsync($item[$level])))
  $task.Wait();$result=$task.Result
  $stream=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($result.GetInputStreamAt(0))
  $file=[IO.File]::Create($clip)
  try{$stream.CopyTo($file)}finally{$file.Dispose();$stream.Dispose();$result.Dispose()}
  Write-Output ($item.Id+' '+$level+' '+(Get-Item -LiteralPath $clip).Length)
 }
}
$synth.Dispose()
Write-Output ('Synthesized '+($items.Count*2)+' WAV assets using '+$voice.DisplayName+' '+$voice.Language)
