#!powershell
# SPDX-License-Identifier: LGPL-2.1-or-later

#AnsibleRequires -CSharpUtil Ansible.Basic

# processes on Windows: the same parameters and the same results as
# processes.py, documented there. The action lineadicomando.fleet.processes
# runs this module where the shell is PowerShell. Read from Win32_Process;
# without privilege the command line of another user's process is null.
# PowerShell does not tell names apart by case: $PID is the automatic
# variable of this process, no other may be called $pid.

$spec = @{
    options = @{
        name = @{ type = 'str' }
        pid = @{ type = 'int' }
        ansible = @{ type = 'bool'; default = $false }
        limit = @{ type = 'int'; default = 20 }
        interval = @{ type = 'float'; default = 1.0 }
    }
    supports_check_mode = $true
}
$module = [Ansible.Basic.AnsibleModule]::Create($args, $spec)

$MaxLimit = 200
$MaxCommand = 1024

if ($module.Params.limit -lt 1 -or $module.Params.limit -gt $MaxLimit) {
    $module.FailJson("limit must be from 1 to $MaxLimit")
}
if ($module.Params.interval -lt 0.1 -or $module.Params.interval -gt 5) {
    $module.FailJson("interval must be from 0.1 to 5 seconds")
}

function Get-Table {
    $table = @{}
    foreach ($process in @(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop)) {
        $table[[int]$process.ProcessId] = $process
    }
    $table
}

function Get-Descendants($Parents, $Roots) {
    $children = @{}
    foreach ($key in $Parents.Keys) {
        $parent = $Parents[$key]
        if (-not $children.ContainsKey($parent)) { $children[$parent] = [System.Collections.Generic.List[int]]::new() }
        $children[$parent].Add($key)
    }
    $found = [System.Collections.Generic.HashSet[int]]::new()
    $todo = [System.Collections.Generic.Stack[int]]::new()
    foreach ($root in $Roots) { $todo.Push([int]$root) }
    while ($todo.Count) {
        $current = $todo.Pop()
        if (-not $found.Add($current)) { continue }
        if ($children.ContainsKey($current)) { foreach ($child in $children[$current]) { $todo.Push($child) } }
    }
    , $found
}

function Get-Ancestors($Parents, [int]$Start) {
    $found = [System.Collections.Generic.HashSet[int]]::new()
    $current = $Start
    while ($current -and $found.Add($current)) {
        if (-not $Parents.ContainsKey($current)) { break }
        $current = $Parents[$current]
    }
    , $found
}

function Get-Ticks($Process) {
    [double]$Process.KernelModeTime + [double]$Process.UserModeTime
}

try {
    $first = Get-Table
    $clock = [System.Diagnostics.Stopwatch]::StartNew()
    Start-Sleep -Milliseconds ([int]($module.Params.interval * 1000))
    $second = Get-Table
    $elapsed = [math]::Max($clock.Elapsed.TotalSeconds, $module.Params.interval)
} catch {
    $module.FailJson("cannot read Win32_Process: $($_.Exception.Message)", $_)
}

$parents = @{}
foreach ($key in $second.Keys) {
    # Windows reuses ids: a parent started after its child is not its parent.
    $parent = [int]$second[$key].ParentProcessId
    if ($second.ContainsKey($parent) -and $second[$parent].CreationDate -gt $second[$key].CreationDate) { $parent = 0 }
    $parents[$key] = $parent
}

$chosen = [System.Collections.Generic.HashSet[int]]::new([int[]]@($second.Keys))
if ($null -ne $module.Params.pid) {
    $chosen.IntersectWith((Get-Descendants $parents @($module.Params.pid)))
}
if ($module.Params.ansible) {
    # A PowerShell that Ansible started over SSH: an encoded command under sshd.
    $roots = foreach ($key in $second.Keys) {
        $process = $second[$key]
        if ($process.Name -match '^(powershell|pwsh)\.exe$' -and [string]$process.CommandLine -match '-encodedcommand' -and
            @((Get-Ancestors $parents $key) | Where-Object { $second.ContainsKey($_) -and $second[$_].Name -eq 'sshd.exe' }).Count) {
            $key
        }
    }
    $mine = Get-Ancestors $parents $PID
    $mine.UnionWith((Get-Descendants $parents @($PID)))
    $mine.UnionWith((Get-Descendants $parents @($roots | Where-Object { $mine.Contains($_) })))
    $ours = Get-Descendants $parents @($roots)
    $ours.ExceptWith($mine)
    $chosen.IntersectWith($ours)
}
if ($module.Params.name) {
    $wanted = $module.Params.name.ToLowerInvariant()
    $chosen = [System.Collections.Generic.HashSet[int]]::new([int[]]@($chosen | Where-Object {
        ([string]$second[$_].Name).ToLowerInvariant().Contains($wanted) }))
}

$rows = foreach ($key in $chosen) {
    $process = $second[$key]
    $used = Get-Ticks $process
    if ($first.ContainsKey($key) -and $first[$key].CreationDate -eq $process.CreationDate) {
        $used -= Get-Ticks $first[$key]
    }
    [pscustomobject]@{ id = $key; cpu = [math]::Round($used / 1e7 / $elapsed * 100, 1) }
}
$rows = @($rows | Sort-Object -Property @{ Expression = 'cpu'; Descending = $true }, @{ Expression = 'id'; Descending = $false })

$epoch = [datetime]::new(1970, 1, 1, 0, 0, 0, [System.DateTimeKind]::Utc)
$found = foreach ($row in @($rows | Select-Object -First $module.Params.limit)) {
    $process = $second[$row.id]
    $user = $null
    try {
        $owner = Invoke-CimMethod -InputObject $process -MethodName GetOwner -ErrorAction Stop
        if ($owner.ReturnValue -eq 0) {
            $user = if ($owner.Domain) { "$($owner.Domain)\$($owner.User)" } else { [string]$owner.User }
        }
    } catch { }
    $command = $process.CommandLine
    if ($command -and $command.Length -gt $MaxCommand) { $command = $command.Substring(0, $MaxCommand) }
    $started = $null
    if ($process.CreationDate) {
        $started = [math]::Round(($process.CreationDate.ToUniversalTime() - $epoch).TotalSeconds, 2)
    }
    @{
        pid = $row.id
        ppid = [int]$process.ParentProcessId
        name = [string]$process.Name
        user = $user
        state = $null
        cpu = $row.cpu
        cpu_seconds = [math]::Round((Get-Ticks $process) / 1e7, 2)
        memory = [int64]$process.WorkingSetSize
        started = $started
        command = if ($command) { [string]$command } else { $null }
    }
}

$module.Result.changed = $false
$module.Result.processes = @($found)
$module.Result.matched = $rows.Count
$module.ExitJson()
