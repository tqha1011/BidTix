#!/usr/bin/env bash
# One unattended measurement of the figures the project publishes, about 2 hours: the rush three times (4 CPUs each for
# the application and PostgreSQL), the sale day, then the booking gate benchmark. Everything, with the CPU clock sampled
# next to it, ends up in target/loadtest/campaign-<time>/. Close the IDE and the browser, plug the machine in, and leave
# it alone.
#
#   loadtest/campaign.sh        FORCE=1 runs even on battery or with an IDE or a browser open
set -uo pipefail

if [[ -z ${CAMPAIGN_AWAKE:-} ]] && systemd-inhibit --what=sleep:handle-lid-switch --why="load tests" true 2>/dev/null; then
    CAMPAIGN_AWAKE=1 exec systemd-inhibit --what=sleep:handle-lid-switch --who="load test campaign" \
        --why="load tests are running" "$0" "$@"
fi
cd "$(dirname "$0")/.." || exit 1

mains() { cat /sys/class/power_supply/A*/online 2>/dev/null | head -1; }
browsers() { pgrep -c -x 'brave|chrome|chromium|firefox|zen-bin' || true; }
# jetbrainsd is the Toolbox's idle background service, not an editor
editors() { pgrep -af '[/]idea|[j]etbrains' | grep -vc 'jetbrainsd' || true; }

if [[ ${FORCE:-0} != 1 ]]; then
    [[ $(mains) != 0 ]] || { echo "campaign: the machine runs on battery; plug it in" >&2; exit 1; }
    (($(browsers) == 0)) || { echo "campaign: close the browser first" >&2; exit 1; }
    (($(editors) == 0)) || { echo "campaign: close the IDE first" >&2; exit 1; }
fi

out=$PWD/target/loadtest/campaign-$(date +%Y%m%d-%H%M%S)
mkdir -p "$out"
step_file=$out/step
echo start >"$step_file"

say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$out/campaign.log"; }

machine() {
    say "machine: mains $(mains), profile $(cat /sys/firmware/acpi/platform_profile 2>/dev/null), energy $(cat /sys/devices/system/cpu/cpu0/cpufreq/energy_performance_preference 2>/dev/null), load $(cut -d' ' -f1-3 /proc/loadavg), browser processes $(browsers), IDE processes $(editors)"
}

# CPU clock, temperature and the application's memory every 15 s
sample() {
    local zone mhz temp mem ids
    zone=$(grep -l x86_pkg_temp /sys/class/thermal/thermal_zone*/type 2>/dev/null | head -1)
    echo "time,step,mean_mhz,temp_c,app_mem,mains" >"$out/machine.csv"
    while true; do
        mhz=$(awk '/^cpu MHz/ {s += $4; n++} END {if (n) printf "%.0f", s / n}' /proc/cpuinfo)
        temp=
        if [[ -n $zone ]]; then temp=$(($(cat "${zone%type}temp") / 1000)); fi
        ids=$(docker ps -q --filter label=com.docker.compose.project=bidtix-loadtest --filter label=com.docker.compose.service=app)
        mem=
        # shellcheck disable=SC2086
        if [[ -n $ids ]]; then mem=$(docker stats --no-stream --format '{{.MemUsage}}' $ids | awk '{print $1}' | head -1); fi
        echo "$(date +%H:%M:%S),$(cat "$step_file"),$mhz,$temp,$mem,$(mains)" >>"$out/machine.csv"
        sleep 15
    done
}

rush() {
    local name=$1 status result
    echo "$name" >"$step_file"
    say "$name: started"
    APP_CPUS=4 DB_CPUS=4 ROUNDS=1 LEVELS="25 50 100 200" LEVEL_SECONDS=60 CONFIRM=60 WARM_MIN=5 WARM_MAX=6 \
        loadtest/run.sh rush >"$out/$name.out" 2>&1
    status=$?
    result=$(sed -n 's/^== result: //p' "$out/$name.out")
    if [[ -n $result ]]; then cp "$result" "$out/$name.md"; fi
    # the logs this pass wrote; those of earlier runs stay where they are
    mkdir -p "$out/$name-logs"
    find target/loadtest/logs -type f -newer "$step_file" -exec cp {} "$out/$name-logs/" \; 2>/dev/null
    say "$name: exit $status, result ${result:-none}"
    sleep 60
}

machine
say "claim rule, set before the runs: a level of open requests is claimed only if every measurement of it in all three passes has under 1% failed requests (a wrong answer counts) and a p95 under 500 ms over all requests"
say "commit $(git rev-parse --short HEAD); uncommitted: $(git status --porcelain | tr '\n' ' ')"
sample &
sampler=$!
trap 'kill "$sampler" 2>/dev/null' EXIT

for pass in 1 2 3; do rush "rush-$pass"; done

echo sale-day >"$step_file"
machine
say "sale-day: started"
loadtest/soak.sh >"$out/sale-day.out" 2>&1
say "sale-day: exit $?"
report=$(sed -n 's/^== [0-9:]* report: //p' "$out/sale-day.out")
if [[ -n $report ]]; then cp -r "$(dirname "$report")" "$out/sale-day"; fi
sleep 60

echo bench-gate >"$step_file"
machine
say "bench-gate: started"
rm -f target/benchmark/booking-gate-on.md target/benchmark/booking-gate-off.md
make bench-gate >"$out/bench-gate.out" 2>&1
say "bench-gate: exit $?"
cp target/benchmark/booking-gate-on.md target/benchmark/booking-gate-off.md "$out/" 2>/dev/null

machine
say "campaign finished: $out"
