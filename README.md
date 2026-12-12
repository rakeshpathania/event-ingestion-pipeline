# Event Ingestion Pipeline

[![CI](https://github.com/rakeshpathania/event-ingestion-pipeline/actions/workflows/ci.yml/badge.svg)](https://github.com/rakeshpathania/event-ingestion-pipeline/actions/workflows/ci.yml)

A production-style service that accepts high volumes of events over HTTP, buffers them in a queue and writes them to PostgreSQL, without losing or duplicating any.

Built with **NestJS, BullMQ, Redis and PostgreSQL**, with **Prometheus and Grafana** for metrics and **k6** for load testing. One `docker compose up` runs the whole thing.

It is the kind of pipeline that sits behind analytics, activity tracking or audit logging: clients fire events and forget, and the system has to absorb bursts, survive bad input and database outages, and tell you what it is doing.

## Live demo

**Link coming soon.** Once it's deployed, the demo URL opens a page with copy-paste examples, and the public demo key is `demo-public-key`.

It runs on free hosting, so it sleeps when idle and the first request can take up to a minute. To keep within one free instance, the demo runs the worker inside the API process (`RUN_WORKER_IN_API=true`) and has much lower rate limits than the defaults.

## Architecture

```mermaid
flowchart LR
  C[Clients] -->|POST /events/batch<br/>x-api-key| A[API<br/>NestJS]
  A -->|token bucket<br/>per API key| R[(Redis)]
  A -->|addBulk, jobId = eventId| Q[[BullMQ queue<br/>events]]
  Q --> W1[Worker]
  Q --> W2[Worker ...]
  W1 -->|batched INSERT<br/>ON CONFLICT DO NOTHING| P[(PostgreSQL)]
  W1 -.->|final failure| D[[DLQ<br/>events-dlq]]
  D -.->|POST /dlq/:id/replay| Q
  A & W1 --> M[Prometheus] --> G[Grafana]
```

The API and the worker are separate processes built from the same image, so they scale independently (`docker compose up --scale worker=3`).

## What it handles

| Concern | How |
| --- | --- |
| **Duplicates** | Three layers: the client's `eventId` is the BullMQ job id (a re-sent event is dropped while the first job is still kept), the worker's insert is `ON CONFLICT (event_id) DO NOTHING`, and repeats inside one batch are skipped too. Retries can never create a second row. |
| **Bursts** | `POST /events/batch` takes up to 500 events per request and queues them with one `addBulk` round trip. |
| **Abusive clients** | Per-API-key token bucket in a Redis Lua script: atomic across API instances, clock taken from Redis `TIME` so skewed hosts agree. A batch of N events costs N tokens. Returns `429` with `Retry-After`. |
| **Overload** | Backpressure: when the queue backlog passes `MAX_QUEUE_DEPTH`, the API answers `503` with `Retry-After` instead of letting Redis grow without bound. |
| **Database blips** | Failed jobs retry with exponential backoff (`JOB_ATTEMPTS`, `JOB_BACKOFF_MS`). |
| **Bad input** | Request validation with `class-validator` (unknown fields rejected, 32 KB payload cap). Events the worker can't handle, such as an unsupported `schemaVersion`, fail at once with `UnrecoverableError` rather than burning retries. |
| **Poison events** | Once a job will not be retried it is copied to a dead-letter queue with its reason. `GET /dlq`, `POST /dlq/:id/replay`, `POST /dlq/replay` and `DELETE /dlq/:id` let an operator inspect, re-run or drop them. |
| **Write throughput** | Write coalescing: concurrent jobs in a worker share one multi-row `INSERT ... SELECT FROM unnest(...)`, so hundreds of round trips become one, while each job still gets its own success or error for retries. |
| **Deploys** | Graceful shutdown: the worker stops taking jobs, finishes in-flight ones and flushes its pending batch before exiting. Migrations run once, under a Postgres advisory lock, before the API and worker start. |
| **Visibility** | `/metrics` on the API and every worker: throughput, rejections by reason, failures, dead letters, queue depth by state, per-event processing time and end-to-end lag. A Grafana dashboard is provisioned automatically. `/health` checks Postgres and Redis. |

## Quick start

Needs Docker.

```bash
git clone https://github.com/rakeshpathania/event-ingestion-pipeline.git
cd event-ingestion-pipeline
docker compose up -d --build
```

| Service | URL |
| --- | --- |
| API | http://localhost:3000 |
| Grafana dashboard | http://localhost:3002/d/event-ingestion (anonymous view) |
| Prometheus | http://localhost:9090 |

Send some events (the default dev keys come from `docker-compose.yml`; set `API_KEYS` to change them):

```bash
curl -X POST localhost:3000/events \
  -H 'content-type: application/json' -H 'x-api-key: dev-key-1' \
  -d '{"eventId":"evt-001","type":"page.view","source":"web","payload":{"path":"/pricing"}}'
# {"accepted":1,"eventIds":["evt-001"]}

curl -X POST localhost:3000/events/batch \
  -H 'content-type: application/json' -H 'x-api-key: dev-key-1' \
  -d '{"events":[{"type":"click","source":"web"},{"type":"signup","source":"web","schemaVersion":9}]}'

curl localhost:3000/dlq -H 'x-api-key: dev-key-1'   # the schemaVersion 9 event is here
```

## API

All endpoints except `/health` and `/metrics` need an `x-api-key` header.

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/events` | Ingest one event. `202` with the assigned `eventId`. |
| `POST` | `/events/batch` | Ingest `{ "events": [...] }`, up to `MAX_BATCH_SIZE`. |
| `GET` | `/dlq?limit=50` | Dead-lettered events with their failure reason. |
| `POST` | `/dlq/:id/replay` | Put one event back on the main queue. |
| `POST` | `/dlq/replay` | Replay everything in the DLQ. |
| `DELETE` | `/dlq/:id` | Drop a dead-lettered event. |
| `GET` | `/` | Demo page with copy-paste examples (no key needed). |
| `GET` | `/health` | Postgres and Redis status (`503` if either is down). |
| `GET` | `/metrics` | Prometheus metrics. |

Event fields: `type` and `source` are required; `eventId` (de-duplication key, generated if absent), `occurredAt` (ISO 8601, defaults to receive time), `schemaVersion` (default 1) and `payload` (JSON object) are optional.

Responses worth handling in a client: `400` invalid event (reasons listed), `401` bad key, `413` batch larger than the key's whole rate budget, `429` rate limited, `503` backlog too deep. `429` and `503` carry `Retry-After`.

## Load test

[`load/ingest.js`](load/ingest.js) sends batches of 50 events at a constant request rate:

```bash
docker run --rm --network event-ingestion_default -v "$PWD/load:/load" \
  -e BASE_URL=http://api:3000 -e RATE=100 grafana/k6 run /load/ingest.js
```

Measured on a single 4 vCPU / 16 GB machine running everything (API, one worker, Redis, Postgres, Prometheus, Grafana and k6 itself):

| | Result |
| --- | --- |
| Events accepted | ~5,000 events/s for 60 s (300k events), **0 failed requests** |
| API latency per 50-event batch | median 277 ms, p95 472 ms |
| Worker | ~4,000 events/s stored by one worker process |

Pushing well past that makes the protections visible: an earlier run at ~10k events/s got `429`s from the rate limiter and `503`s from backpressure while the worker kept a steady pace, rather than Redis filling up. Numbers on your machine will differ; run it and watch the dashboard.

## Deploy your own demo

The repo includes a [Render Blueprint](render.yaml) for a free deployment: one web service and a free Key Value (Redis) instance on Render, and a free Postgres database on [Neon](https://neon.com).

1. On Neon, create a project (region AWS US East to match the Blueprint). Copy its connection string with **connection pooling turned off**; the migration runner holds a session-level advisory lock, which a transaction pooler can't keep.
2. On Render, choose **New > Blueprint**, connect this repository and paste the Neon string as `DATABASE_URL` when asked.
3. Render builds the Dockerfile, runs the migrations and starts the API with the worker in the same process. `/health` reports Postgres and Redis.

| Variable | Demo value | Why |
| --- | --- | --- |
| `RUN_WORKER_IN_API` | `true` | Free instances can't run a separate background worker. |
| `API_KEYS`, `DEMO_API_KEY` | `demo-public-key` | A public key, shown on the demo page. |
| `WORKER_CONCURRENCY` | `20` | Fits a 512 MB instance and a small database. |
| `RATE_LIMIT_CAPACITY`, `RATE_LIMIT_REFILL_PER_SEC` | `60`, `5` | Low enough that visitors can see a `429`. |
| `MAX_BATCH_SIZE`, `MAX_QUEUE_DEPTH` | `50`, `5000` | Keeps the free Redis (in-memory only) small. |

The Key Value instance is named `demo-redis`, and the [redis-rate-limit](https://github.com/rakeshpathania/redis-rate-limit) demo uses the same one, so deploy this Blueprint first.

## Development

Needs Node 22, plus Redis and Postgres (`docker compose up -d postgres redis` is enough).

```bash
npm ci
cp .env.example .env          # placeholders only; export the variables or use your own loader
npm run migrate:dev
npm run dev:api               # terminal 1
npm run dev:worker            # terminal 2
```

```bash
npm run typecheck
npm test                      # unit tests, no infrastructure needed
DATABASE_URL=postgres://app:app@localhost:5432/events_test npm run test:e2e
```

The end-to-end suite boots the real API and worker against Redis and Postgres and covers storage, de-duplication, auth, validation, `413`/`429` rate limiting, dead-lettering with replay and discard, health and metrics. The token bucket has its own suite, including a concurrency test that 80 simultaneous takes from a 50-token bucket let exactly 50 through. CI runs everything on each push against Postgres and Redis service containers, then builds the Docker image.

### Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `API_KEYS` | `dev-key-1` | Comma separated allowed keys |
| `DATABASE_URL` / `REDIS_URL` | local | Connection strings |
| `RATE_LIMIT_CAPACITY` / `RATE_LIMIT_REFILL_PER_SEC` | 2000 / 1000 | Token bucket per key (events) |
| `MAX_BATCH_SIZE` | 500 | Events per batch request |
| `MAX_QUEUE_DEPTH` | 100000 | Backlog that triggers `503` |
| `JOB_ATTEMPTS` / `JOB_BACKOFF_MS` | 5 / 500 | Retries and exponential backoff base |
| `WORKER_CONCURRENCY` | 200 | Jobs in flight per worker |
| `INSERT_BATCH_SIZE` / `INSERT_MAX_WAIT_MS` | 500 / 5 | Write coalescing |

## Project layout

```
src/
  main.ts, worker.ts          entry points for the two processes
  events/                     controller, service (backpressure), DTOs, repository, insert batcher
  queue/                      queue wiring, worker processor, dead-letter decision
  dlq/                        dead-letter inspection and replay API
  common/                     API key guard, token bucket rate limiter
  metrics/ health/ database/  Prometheus metrics, health check, migrations
test/unit, test/e2e           Jest suites
load/                         k6 script
grafana/ prometheus/          provisioned dashboard and scrape config
```

## License

MIT
