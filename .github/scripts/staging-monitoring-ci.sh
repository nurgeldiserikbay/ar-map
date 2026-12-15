# Source only inside staging-compose-ci.sh: use its environment and cleanup.
# Recreate services and collectors together so shared network namespaces are fresh.
docker pull prom/prometheus:v3.5.0
export AR_MAP_PROMETHEUS_IMAGE="$(docker image inspect prom/prometheus:v3.5.0 --format '{{index .RepoDigests 0}}')"
node infra/monitoring/validate.mjs
compose down --volumes --remove-orphans
compose(){ docker compose --project-name armap-staging -f infra/staging/compose.yaml -f infra/monitoring/compose.override.yaml -f "$tmp/ci.yaml" "$@"; }
compose config --quiet
compose up -d --wait --wait-timeout 90
bash infra/staging/smoke.sh
# Query collectors using Node from their shared service namespaces.
query(){
  compose exec -T "$1" node -e 'fetch("http://127.0.0.1:9090/api/v1/query?query="+encodeURIComponent(process.argv[1]),{signal:AbortSignal.timeout(3000)}).then(async r=>{if(!r.ok)throw Error("HTTP "+r.status);const j=await r.json();if(j.status!=="success")throw Error("query failed");console.log(JSON.stringify(j.data.result))}).catch(e=>{console.error(e.message);process.exit(1)})' "$2"
}
for service in api identity; do
  ready=0
  for i in $(seq 1 30); do
    if query "$service" up | node -e 'let b="";process.stdin.on("data",x=>b+=x);process.stdin.on("end",()=>{try{const r=JSON.parse(b);if(r.length!==1||r[0].value[1]!=="1")process.exit(1)}catch{process.exit(1)}})'; then ready=1; break; fi
    sleep 2
  done
  [[ "$ready" == 1 ]] || { compose logs --tail=50 "monitor-$service"; exit 1; }
  query "$service" armap_service_info | node -e 'let b="";process.stdin.on("data",x=>b+=x);process.stdin.on("end",()=>{const r=JSON.parse(b);if(r.length!==1||r[0].metric.service!==process.argv[1]||r[0].value[1]!=="1")process.exit(1)})' "$service"
  id="$(compose ps -q "monitor-$service")"
  [[ "$(docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "$id")" == true ]]
  [[ "$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$id")" == 0 ]]
  compose exec -T "monitor-$service" /bin/promtool check rules /etc/prometheus/alerts.yml
  printf 'MONITOR_SCRAPE_OK %s\n' "$service"
done
# Metrics must not be reachable on either service's bridge IP or published API.
for port in "$API_LOOPBACK_PORT" "$IDENTITY_LOOPBACK_PORT"; do
  [[ "$(curl --noproxy '*' -sS --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/metrics")" == 404 ]]
done
echo MONITORING_RUNTIME_OK

# Real fault, real production rule duration: pause the API, not the collector.
# Query via a disposable process in the collector namespace, independent of API.
(
  api_id="$(compose ps -q api)"
  monitor_id="$(compose ps -q monitor-api)"
  trap 'docker unpause "$api_id" >/dev/null 2>&1 || true' EXIT
  probe(){
    docker run --rm --network "container:$monitor_id" --read-only --cap-drop ALL --security-opt no-new-privileges --memory 128m --pids-limit 32 armap:staging node -e '
      const want=process.argv[1];
      const get=async path=>{const r=await fetch("http://127.0.0.1:9090"+path,{signal:AbortSignal.timeout(3000)});if(!r.ok)throw Error("HTTP "+r.status);const j=await r.json();if(j.status!=="success")throw Error("query failed");return j.data};
      (async()=>{const u=await get("/api/v1/query?query=up");const a=await get("/api/v1/alerts");const alerts=a.alerts.filter(x=>x.labels.alertname==="ARMapMetricsUnavailable"&&x.labels.job==="armap-api"&&x.labels.severity==="critical");const up=u.result.length===1&&u.result[0].metric.job==="armap-api"?u.result[0].value[1]:"missing";console.log(JSON.stringify({up,states:alerts.map(x=>x.state)}));if(want==="firing"?up!=="0"||!alerts.some(x=>x.state==="firing"):up!=="1"||alerts.length!==0)process.exitCode=1})().catch(e=>{console.error(e.message);process.exitCode=1})' "$1"
  }
  await_state(){
    local want="$1" deadline=$((SECONDS+150))
    while (( SECONDS < deadline )); do
      if probe "$want"; then return 0; fi
      sleep 5
    done
    echo "Alert state not reached: $want" >&2
    return 1
  }
  await_state recovered
  docker pause "$api_id"
  await_state firing
  echo MONITOR_OUTAGE_ALERT_FIRING_OK
  # The independent identity service remains healthy during API fault.
  curl --noproxy '*' --fail --silent --show-error --max-time 5 "http://127.0.0.1:$IDENTITY_LOOPBACK_PORT/readyz" >/dev/null
  query identity up | node -e 'let b="";process.stdin.on("data",x=>b+=x);process.stdin.on("end",()=>{const r=JSON.parse(b);if(r.length!==1||r[0].value[1]!=="1")process.exit(1)})'
  docker unpause "$api_id"
  await_state recovered
  bash infra/staging/smoke.sh
  echo MONITOR_OUTAGE_ALERT_RECOVERY_OK
)
