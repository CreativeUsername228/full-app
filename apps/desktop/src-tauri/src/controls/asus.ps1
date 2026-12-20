# ASUS WMNB adapter. Expose only endpoints with readable, recognized states.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$pc = Get-CimInstance Win32_ComputerSystem -OperationTimeoutSec 4
$video = @(Get-CimInstance Win32_VideoController -OperationTimeoutSec 4)
$state = @{
    model = "$($pc.Manufacturer) $($pc.Model)"
    gpus = @($video | ForEach-Object { $_.Name })
    limit = $null
    eco = $null
}

function Read-AsusStatus([uint32]$device) {
    try {
        $response = Invoke-CimMethod -InputObject $controller -MethodName DSTS -Arguments @{ Device_ID = $device } -OperationTimeoutSec 4
        if (($response.device_status -band 0xffff0000) -eq 0x10000) {
            return $response.device_status -band 0xffff
        }
    } catch { return $null }
}

function Write-AsusStatus([uint32]$device, [uint32]$value) {
    $response = Invoke-CimMethod -InputObject $controller -MethodName DEVS -Arguments @{
        Device_ID = $device
        Control_status = $value
    } -OperationTimeoutSec 5
    if ($response.result -ne 1) { throw 'Refused' }
    Start-Sleep -Milliseconds 500
    if ((Read-AsusStatus $device) -ne $value) { throw 'Unverified' }
    return $value
}

if ($pc.Manufacturer -match 'ASUS' -and (Get-CimInstance Win32_Battery -OperationTimeoutSec 4)) {
    $controller = Get-CimInstance -Namespace root/wmi -ClassName AsusAtkWmi_WMNB -OperationTimeoutSec 4 -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($controller) {
        $charge = Read-AsusStatus 0x00120057
        if ($charge -ge 40 -and $charge -le 100) { $state.limit = $charge }

        # No firmware MUX changes or forced GPU shutdowns. Require a hybrid ROG/TUF,
        # one active internal panel and an active Intel or AMD integrated adapter.
        if ($pc.Model -match 'ROG|TUF' -and (Read-AsusStatus 0x00090016) -eq 1) {
            $panel = @(Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorConnectionParams -OperationTimeoutSec 4 -ErrorAction SilentlyContinue | Where-Object { $_.Active })
            $active = @($video | Where-Object { $_.CurrentHorizontalResolution -gt 0 })
            $eco = Read-AsusStatus 0x00090020
            if ($panel.Count -eq 1 -and $panel[0].VideoOutputTechnology -in @(6,11,2147483648) -and
                $active.Count -eq 1 -and $active[0].Name -match 'Intel|AMD Radeon\(TM\) Graphics' -and $eco -in @(0,1)) {
                $state.eco = [bool]$eco
            }
        }
    }
}

if ($action -in @('limit','full')) {
    if ($null -eq $state.limit) { throw 'Unsupported' }
    $target = if ($action -eq 'limit') { 80 } else { 100 }
    $state.limit = Write-AsusStatus 0x00120057 $target
} elseif ($action -in @('eco','standard')) {
    if ($null -eq $state.eco) { throw 'Unsupported' }
    $state.eco = [bool](Write-AsusStatus 0x00090020 ([uint32]($action -eq 'eco')))
}
$state | ConvertTo-Json -Compress
