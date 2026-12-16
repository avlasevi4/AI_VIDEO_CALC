$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe).Source
$taskName = 'AI VIDEO CALC - Dreamina quotes'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$script = Join-Path $PSScriptRoot 'dreamina-update.mjs'
$arguments = '"' + $script + '"'
$existing = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue
if ($existing -and ($existing.Actions.Arguments -ne $arguments -or $existing.Actions.Execute -ne $node)) { throw 'Уже существует другое задание с таким именем.' }
$trigger = New-ScheduledTaskTrigger -Daily -At '10:00'
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
$action = New-ScheduledTaskAction -Execute $node -Argument $arguments -WorkingDirectory $root
Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Dreamina Canvas CLI: refresh private estimates without rendering.' -Force | Select-Object TaskName,State
Get-ScheduledTaskInfo -TaskName $taskName | Select-Object NextRunTime
