# Local demo checks only. Do not change the system network or require a Python installation.
[CmdletBinding()]
param([ValidateRange(1024,65535)][int]$Port)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $root
$report=Join-Path $root ('offline-check-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.txt')
$encoding=New-Object Text.UTF8Encoding($true)
$stage='检查启动目录'
function Write-DemoResult([string]$Line) {
    Write-Host $Line
    [IO.File]::AppendAllText($report,$Line+[Environment]::NewLine,$encoding)
}
function Test-DemoCondition($Ok) {
    if (!$Ok) { throw '验收条件不满足' }
}
function Get-DemoPage([string]$Path,$Payload=$null) {
    $req=[Net.HttpWebRequest]::Create("$origin$Path")
    $req.Proxy=$null
    $req.AllowAutoRedirect=$false
    $req.Timeout=50000
    if($session){ $req.Headers['Authorization']="Bearer $session" }
    if($null -ne $Payload) {
        $req.Method='POST'
        $req.ContentType='application/json'
        $bytes=[Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Depth 6 -Compress))
        $req.ContentLength=$bytes.Length
        $stream=$req.GetRequestStream()
        try { $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
    }
    $response=$req.GetResponse()
    try {
        Test-DemoCondition ([int]$response.StatusCode -eq 200)
        $reader=New-Object IO.StreamReader($response.GetResponseStream(),[Text.Encoding]::UTF8)
        try {return $reader.ReadToEnd()} finally {$reader.Dispose()}
    } finally { $response.Dispose() }
}
function Get-DemoData([string]$Path,$Payload=$null) {
    $result=Get-DemoPage "/api/$Path" $Payload | ConvertFrom-Json
    Test-DemoCondition ($result.code -eq 200)
    return $result.data
}
try {
    Write-DemoResult ('FoodSurveillance 2.4.0 · 本机演示自检 · '+(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'))
    Write-DemoResult '网络是否完全断开需现场人工确认。请先运行 Start.cmd。'
    $cfg=ConvertFrom-StringData (Get-Content -LiteralPath (Join-Path $root '.foodsurveillance\runtime-v240.env') -Raw)
    $project=$cfg.COMPOSE_PROJECT_NAME
    Test-DemoCondition ($project -match '^fsdemo-[0-9a-f]{12}$')
    $stage='匹配当前目录的本机前端容器与端口'
    $container=@(docker ps -q --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=frontend')
    Test-DemoCondition ($LASTEXITCODE -eq 0 -and $container.Count -eq 1)
    $binding=docker port $container[0] 80/tcp
    Test-DemoCondition ($LASTEXITCODE -eq 0 -and $binding -match '^127\.0\.0\.1:(\d{4,5})$')
    if (!$Port) { $Port=[int]$Matches[1] }
    Test-DemoCondition ($LASTEXITCODE -eq 0 -and $binding -eq "127.0.0.1:$Port")
    $origin="http://127.0.0.1:$Port"
    $session=$null
    $stage='网页、API 版本和数据库缓存就绪状态'
    $html=Get-DemoPage '/incidents'
    Test-DemoCondition ($html.Contains('name="application-version" content="2.4.0"'))
    Test-DemoCondition ((Get-DemoPage '/api/ready').Trim() -eq 'UP')
    # Read the version marker even if an older PowerShell JSON parser cannot parse an OpenAPI object.
    Test-DemoCondition ((Get-DemoPage '/api/v3/api-docs') -match '"version"\s*:\s*"2\.4\.0"')
    Write-DemoResult "通过　前端、后端与就绪检查　$origin"
    $stage='巡检兼容评测页'
    $audit=Get-DemoPage '/inspection-compat-v2.3.1.html'
    Test-DemoCondition ($audit.Contains('id="snapshot"') -and $audit.Contains('"historical"') -and $audit.Contains('"recent"'))
    Write-DemoResult '通过　新旧巡检模型对照页'
    $stage='完整推理组件'
    $health=Get-DemoData 'ml-inspection/dl-health'
    Test-DemoCondition ($health.status -eq 'UP' -and $health.cnFoodModelLoaded -and $health.usFoodModelLoaded -and
        $health.inspectionModelLoaded -and $health.ocrLoaded -and $health.semanticEncoderLoaded -and
        $health.hazardDetectorLoaded -and $health.xgbLoaded)
    Write-DemoResult '通过　完整版推理组件和 OCR 已加载。实际识图请另用模拟图片操作。'
    $stage='演示账号登录和角色核对'
    foreach($name in 'student_zhang','stall_wang','admin'){
        $session=$null
        $auth=Get-DemoData 'auth/login' @{username=$name;password='123456'}
        $session=$auth.token
        $role=(Get-DemoData 'auth/info').role
        $roles=@{student_zhang='STUDENT';stall_wang='STALL_STAFF';admin='ADMIN'}
        Test-DemoCondition ($role -eq $roles[$name])
    }
    Write-DemoResult '通过　消费者、门店、监管三个演示角色'
    $stage='模拟混批和事件范围预览'
    $ids=@()
    foreach($suffix in 'A','B'){
        $code="D21-EGG-$suffix"
        $lot=(Get-DemoData "trace/DEMO/lots?q=$code").rows[0]
        Test-DemoCondition ($lot.code -eq $code)
        $ids+=[long]$lot.lotId
    }
    $scope=(Get-DemoData 'incidents/DEMO/preview' @{lotIds=$ids}).scope
    Test-DemoCondition ($scope.confirmed -eq 3 -and $scope.pending -eq 1 -and $scope.totals.枚.used -eq 53 -and $scope.totals.枚.available -eq 95)
    Write-DemoResult '通过　模拟 A、B 两批合计投料 53 枚，结余 95 枚，确认 3 锅，另 1 锅待核实'
    $stage='真实模型推理'
    foreach($domain in 'CN','US'){
        $dish=(Get-DemoData "dish/page?size=1&dataDomain=$domain").records[0]
        $prediction=(Get-DemoData 'cross-hazard/inspect-dish' @{dishId=$dish.id;currentStorageHours=1.5;currentEnvTemp=25}).mlPrediction
        Test-DemoCondition ($prediction.modelArchitecture -like '*FT-Transformer*' -and $prediction.routedDomain -eq $domain)
    }
    $inspection=Get-DemoData 'ml-inspection/evaluate-stall' @{stallId=1;dishName='番茄炒鸡蛋';facilityCategory='restaurant_general';violationText='模拟冷藏设备记录异常'}
    Test-DemoCondition ($inspection.modelArchitecture -like '*FT-Transformer*')
    Write-DemoResult '通过　中餐、进口食品、现场巡检三路模型实际推理'
    Write-DemoResult 'PASS　自动自检完成。尚需人工确认断网状态、浏览器界面与重启后记录。'
    Write-Host "报告保存在 $report"
    exit 0
} catch {
    Write-DemoResult "FAIL　失败环节　$stage"
    Write-DemoResult '请核对已启动本目录的完整版、端口和初始演示数据。保留本报告，无需发送运行配置。'
    exit 1
}
