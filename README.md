# API Gateway Playground

A local KrakenD setup demonstrating pass-through, BFF aggregation, and JWT-protected endpoints.

## Structure

```
playground/
├── services/          # All services
│   ├── users/         # OpenAPI spec, mocked by Prism
│   ├── customer/
│   ├── playback/
│   └── auth/          # JWT server (issues RS256 tokens + serves JWKS)
├── gateway/           # KrakenD config (templates + settings)
│   ├── krakend.tmpl
│   └── templates/
└── client/            # Public-facing spec
    └── spec/gateway-openapi.yaml
```

## Start

```bash
docker compose up --build
```

Gateway → `http://localhost:8080`
Auth server → `http://localhost:3001`

Get a test token:
```bash
curl "http://localhost:3001/token?sub=usr_123"
```

---

## Development cycle

Backend teams ship OpenAPI specs → you wire them into the gateway → expose a stable client-facing contract.

### 1. Drop the service spec

`services/<name>/openapi.yaml`

### 2. Create a gateway template

`gateway/templates/<name>.tmpl`:

```
{{define "<name>"}}
{
  "endpoint": "/<path>",
  "method": "GET",
  "output_encoding": "no-op",
  "backend": [{
    "url_pattern": "/<upstream-path>",
    "encoding": "no-op",
    "method": "GET",
    "host": ["{{ env "<NAME>_HOST" }}"]
  }]
}
{{end}}
```

Reference it in `gateway/krakend.tmpl`:
```json
"endpoints": [
  ...,
  {{ template "<name>" . }}
]
```

### 3. Add the mock service to docker-compose

```yaml
<name>-service:
  image: stoplight/prism:4
  command: mock -h 0.0.0.0 /specs/openapi.yaml
  volumes:
    - ./services/<name>/openapi.yaml:/specs/openapi.yaml:ro
  networks:
    - gateway-net
```

Add the env var under `gateway`:
```yaml
- <NAME>_HOST=http://<name>-service:4010
```

### 4. Expose it in the client spec

Add the endpoint to `client/spec/gateway-openapi.yaml`. This is what clients see — keep it stable regardless of internal changes.

### Calling the gateway

Public endpoint:
```js
const res = await fetch("http://localhost:8080/users/usr_123");
const user = await res.json();
```

Protected endpoint (JWT required):
```js
const token = await fetch("http://localhost:3001/token?sub=usr_123").then(r => r.text());

const res = await fetch("http://localhost:8080/my-playback?user_id=usr_123", {
  headers: { Authorization: `Bearer ${token}` },
});
const { history, recommendations } = await res.json();
```

---

## Practice: add a `notifications` service

You have a spec that exposes `GET /notifications` returning a list of alerts for a user.

1. Create `services/notifications/openapi.yaml` with that endpoint
2. Create `gateway/templates/notifications.tmpl` as a pass-through
3. Add `notifications-service` to `docker-compose.yaml` with `NOTIFICATIONS_HOST`
4. Add `{{ template "notifications" . }}` to `gateway/krakend.tmpl`
5. Add the endpoint to `client/spec/gateway-openapi.yaml`

---

## Scaling up: KrakenD Enterprise

At scale, writing gateway templates manually becomes a maintenance burden. The manual translation layer is the main risk — backends change their specs, templates drift silently.

KrakenD EE eliminates this:

**Current (CE):**
```
services/<name>/openapi.yaml
   ↓  you write this
gateway/templates/<name>.tmpl
   ↓  you write this
client/spec/gateway-openapi.yaml
```

**With EE:**
```
services/<name>/openapi.yaml
   ↓  krakend openapi import  (generated)
gateway/krakend.json
   ↓  krakend openapi export  (generated)
client/spec/gateway-openapi.yaml
```

```bash
# Generate gateway config from a service spec
krakend openapi import -s services/<name>/openapi.yaml -b gateway/krakend.json -o gateway/krakend.json

# Regenerate the client-facing spec from the gateway config
krakend openapi export --config gateway/krakend.json --out client/spec/gateway-openapi.yaml
```

BFF aggregation, auth, and rate limiting are configured via `x-krakend` extensions directly in the service spec — backend teams own it end-to-end:

```yaml
# services/playback/openapi.yaml
paths:
  /my-playback:
    get:
      x-krakend:
        extra_config:
          auth/validator:
            alg: RS256
        backend:
          - url_pattern: /playback/history
            group: history
          - url_pattern: /playback/recommendations
            group: recommendations
```

| | CE (this playground) | EE |
|---|---|---|
| Who writes templates? | Platform/infra team | Nobody — generated |
| Who configures auth/rate limit? | Platform team in `.tmpl` | Backend team in their spec |
| Client spec | Maintained manually | Auto-generated on export |
| Risk of drift | High | Low |

Requires a license — request a trial at https://www.krakend.io/enterprise/
