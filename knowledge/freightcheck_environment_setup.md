# FreightCheck — Environment & Setup

**Version**: 2.0
**Status**: Draft for implementation
**Author**: Basit Ali
**Last Updated**: 2026-12-16
**Supersedes**: v1.0 (2026-04-18)

---

## Purpose

Every environment variable, external account, and setup step needed to run FreightCheck locally, in CI, and in production. No prior project knowledge assumed. This document is the **authority for every variable name and default**; other specs refer to it.

Provider names, model ids, free-tier limits, and platform behaviour below were accurate when written and **change often**. Where a value is marked *confirm at implementation time*, check the provider's current documentation, set the value, and record what you chose in `notes/manual_steps.md`.

### What changed from v1

| Area | Change |
|---|---|
| Hosting | Render removed. Backend on Google Cloud Run, originals in a Cloud Storage bucket, jobs driven by Cloud Scheduler; frontend stays on Vercel |
| Models | One Gemini variable set replaced by model **roles** (primary, comparison, generator, embedding) with per-provider keys and an explicit "trains on data" declaration |
| New services | Langfuse (tracing), Atlas Vector Search, an IMAP mailbox, optional ERPNext in Docker |
| Security | Admin login, API key pepper, signing and encryption secrets, internal token |
| Removed | LangSmith variables, `UPLOAD_CACHE_TTL_SECONDS` (the in-memory upload cache is gone), `GEMINI_MODEL`, `GEMINI_MAX_RETRIES` |
| Docker | Now used for local development of the optional ERPNext and for the production image; still optional for the core dev loop |

---

## 1. Prerequisites

| Tool | Version | Why |
|---|---|---|
| Python | 3.11+ | Backend runtime |
| `uv` | latest | Python dependency manager (`pip` works as a fallback) |
| Node.js | 20+ (LTS) | Frontend build and dev server |
| Git | any | Repository |
| Docker | recent | Production image; optional local ERPNext; the eval image (renderer libraries) |
| MongoDB | Atlas free tier (M0) recommended; a local container works for everything except Atlas Vector Search | Persistence |
| `gcloud` CLI | recent | Cloud Run, Cloud Storage, Scheduler, Secret Manager |

The synthetic dataset renderer needs system libraries (the PDF renderer's text and graphics libraries). They are installed in the **eval Docker image** (`backend/Dockerfile.eval`); installing them on a developer machine is optional and documented in `backend/eval/README.md`.

---

## 2. External Accounts

### 2.1 Gemini (primary model role)

1. https://aistudio.google.com/app/apikey, sign in, **Create API key**. Copy it once.
2. Set `GEMINI_API_KEY`.

**Training terms.** The free tier of the Gemini API may use submitted content to improve Google's products; paid usage is governed by different terms. FreightCheck therefore starts with `GEMINI_TRAINS_ON_DATA=true`, which **blocks `real` sessions** (the data-class policy). Only after you enable billing on the key's project and **confirm the current terms yourself** may you set `GEMINI_TRAINS_ON_DATA=false`. Record the date and the terms you checked in `notes/manual_steps.md`.

**Model ids** (`LLM_PRIMARY_MODEL`): v1 used `gemini-2.5-flash`. Confirm the current Flash-class model that accepts native PDF input and structured output, and set it. Model ids are configuration, never code.

### 2.2 Comparison and generator providers

| Role | Default provider | Purpose | Notes |
|---|---|---|---|
| `comparison` | Mistral (a small vision-capable model) | Cross-model comparison on the 30-shipment subset | Free "experiment" tier; phone verification; limits and training terms **confirm at implementation time** |
| `generator` | Groq (an open-weight text model) | Writes synthetic free text for the dataset builder | Free tier; text only; phone verification; confirm limits and terms |

Both are reached through the OpenAI-compatible adapter. Set `MISTRAL_API_KEY`, `GROQ_API_KEY`, and the model ids (`LLM_COMPARISON_MODEL`, `LLM_GENERATOR_MODEL`) after checking each provider's current model list. **Both providers' free tiers must be treated as training on submitted data** (`MISTRAL_TRAINS_ON_DATA=true`, `GROQ_TRAINS_ON_DATA=true`, the defaults): they are for **synthetic data only**.

### 2.3 Embeddings

Used for similar-case retrieval. Default: Gemini's embedding model through the same key (`LLM_EMBEDDING_PROVIDER=gemini`). Confirm the model id and its output dimension and set both (`LLM_EMBEDDING_MODEL`, `EMBEDDING_DIMENSIONS`). **The Atlas vector index dimension must equal `EMBEDDING_DIMENSIONS`**; changing the model means re-embedding and recreating the index (ADR 0004).

### 2.4 MongoDB Atlas

1. https://www.mongodb.com/cloud/atlas/register; create a free (M0) cluster in a region near your Cloud Run region.
2. **Database Access**: a database user with read and write on one database; strong generated password; copy it once.
3. **Network Access**: Cloud Run egress addresses are not fixed, so for the MVP allow `0.0.0.0/0` **and rely on strong credentials and TLS**. Record this in `notes/manual_steps.md` as an accepted risk; tighten with a static egress address if you later need to.
4. Connect, then **Connect your application**, and copy the `mongodb+srv://` string. Put the password in and append `/freightcheck?retryWrites=true&w=majority`.
5. Set `MONGODB_URI`.

**Indexes** are created at startup by `ensure_indexes()`. **The Atlas Vector Search index** is created once, by hand or script, on `resolved_cases`:

```json
{
  "fields": [
    { "type": "vector", "path": "embedding", "numDimensions": <EMBEDDING_DIMENSIONS>, "similarity": "cosine" },
    { "type": "filter", "path": "check_id" },
    { "type": "filter", "path": "severity" }
  ]
}
```

Name it as `CASE_INDEX_NAME` (default `resolved_cases_vec`). **Confirm that your tier supports vector search indexes** and how many it allows. If it does not, set `CASE_INDEX=memory` (the in-process implementation with the same interface) and note it.

### 2.5 Google Cloud

1. Create or choose a project; enable billing (required for Cloud Run, Scheduler, and for the Gemini paid-terms step above if you use the same project).
2. Enable the APIs: Cloud Run, Artifact Registry, Cloud Storage, Secret Manager, Cloud Scheduler.
3. **Region**: choose one near your users and your Atlas cluster (for example a Mumbai region; confirm it offers every service above). Use it everywhere.
4. **Bucket** for originals: uniform bucket-level access, public access prevented, same region. Name it `GCS_BUCKET`. Optionally add a lifecycle rule deleting objects older than `ORIGINALS_TTL_DAYS_REAL`'s maximum plus 7 days as a safety net behind the application's retention sweep.
5. **Service account** for the service with only: Storage object access on that bucket, Secret Manager secret accessor, and invoker rights as needed. No broad roles.
6. **Secrets** (Secret Manager) for everything marked **secret** in §3, mounted as environment variables at deploy time.

### 2.6 Vercel (frontend)

1. https://vercel.com, sign in with GitHub, import the repository.
2. **Root Directory**: `frontend/`; framework preset Vite (auto-detected).
3. Environment variable `VITE_API_URL` = the Cloud Run service URL.

### 2.7 Langfuse (tracing)

1. https://cloud.langfuse.com (or self-host), create a project, copy the public and secret keys.
2. Set `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_HOST`. Absence of the keys silently disables tracing.
3. **Do not send real-class session content to a hosted Langfuse.** For `real` sessions the tracer exports identifiers, timings, token counts, and cost only, never prompts or responses (Error Handling §12).

### 2.8 Intake mailbox

A **dedicated** mailbox (not a personal one) with IMAP enabled and an application-specific password. Set the `IMAP_*` and `EMAIL_*` variables (Integrations Spec §4.1). Leave `EMAIL_ALLOWED_SENDERS` empty until you have decided who may send (empty rejects everything).

### 2.9 ERPNext (optional, local only)

For connector development and the recorded demo. `docker-compose.erpnext.yml` runs ERPNext from the project's official container setup, with the major version pinned and recorded here once chosen (*confirm the current stable major version at implementation time*). First run creates a site and prints the administrator password. Then run `scripts/erpnext_setup.py` (creates the status field, the least-privilege role, and the integration user, printing its API key and secret once) and `scripts/erpnext_seed.py` (Integrations Spec §3.6). The hosted demo does **not** run ERPNext.

### 2.10 GitHub

Repository secrets for `eval.yml` and deployment: `GEMINI_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `MONGODB_URI`, and the GCP deployment credentials (workload identity preferred over a stored key). `ci.yml` needs **no secrets**.

---

## 3. Environment Variables

**Secret** means: never committed, set in Secret Manager or GitHub secrets, never logged.

### 3.1 Backend — core and security

| Variable | Req | Default | Description |
|---|---|---|---|
| `APP_ENV` | no | `development` | `development`, `test`, or `production`. Enables test-only behaviour (such as `MOCK_ERP_FAILURE_MODE`) only outside production |
| `PORT` | no | `8000` | HTTP port |
| `ALLOWED_ORIGINS` | prod | `http://localhost:5173` | Comma-separated CORS origins |
| `ENABLE_DOCS` | no | `false` | Serve `/docs` |
| `MAX_FILE_SIZE_MB` | no | `10` | Per file |
| `MAX_FILES_PER_PACKET` | no | `6` | |
| `MAX_PAGES_PER_PACKET` | no | `40` | |
| `MAX_PACKET_MB` | no | `40` | Total bytes per packet |
| `ADMIN_PASSWORD_HASH` | **yes** (secret) | none | Argon2 hash of the admin password. Generate with the helper script `scripts/hash_password.py` |
| `SESSION_SECRET` | **yes** (secret) | none | At least 32 random bytes; signs admin tokens |
| `ADMIN_TOKEN_TTL_HOURS` | no | `12` | |
| `API_KEY_PEPPER` | **yes** (secret) | none | Mixed into API key hashes |
| `SECRET_BOX_KEY` | **yes** (secret) | none | A Fernet key; encrypts webhook signing secrets |
| `INTERNAL_TOKEN` | **yes** (secret) | none | Required in `X-Internal-Token` for `/internal/*` |
| `RATE_LIMIT_READ_PER_MIN` | no | `120` | Per credential |
| `RATE_LIMIT_WRITE_PER_MIN` | no | `30` | |
| `RATE_LIMIT_LOGIN_PER_MIN` | no | `5` | Per client address |

### 3.2 Backend — data class and provider declarations

| Variable | Req | Default | Description |
|---|---|---|---|
| `DATA_CLASS_DEFAULT` | no | `synthetic` | Default for uploads that do not say |
| `MCP_DEFAULT_DATA_CLASS` | no | `real` | Default for MCP `audit_shipment` |
| `EMAIL_DATA_CLASS` | no | `real` | Default for email intake |
| `GEMINI_TRAINS_ON_DATA` | no | `true` | `true` blocks real sessions from this provider (fail closed) |
| `MISTRAL_TRAINS_ON_DATA` | no | `true` | As above |
| `GROQ_TRAINS_ON_DATA` | no | `true` | As above |

Add `<PROVIDER>_TRAINS_ON_DATA` for any provider you add. A missing declaration is treated as `true`.

### 3.3 Backend — model roles

| Variable | Req | Default | Description |
|---|---|---|---|
| `LLM_MODE` | no | `live` | `live`, `record`, or `replay`. CI, E2E, and demo use `replay` |
| `LLM_MAX_RETRIES` | no | `2` | Transient-error retries (Error Handling §2.2) |
| `LLM_TIMEOUT_SECONDS` | no | `30` | Per call |
| `LLM_EXTRACTION_TIMEOUT_SECONDS` | no | `60` | Extraction calls |
| `CASSETTE_DIR` | no | `backend/tests/cassettes` | Recorded responses |
| `LLM_PRIMARY_PROVIDER` / `LLM_PRIMARY_MODEL` | **yes** | `gemini` / confirm | Extraction, planner, semantic checks, resolutions |
| `LLM_COMPARISON_PROVIDER` / `LLM_COMPARISON_MODEL` | no | `mistral` / confirm | Cross-model comparison only |
| `LLM_GENERATOR_PROVIDER` / `LLM_GENERATOR_MODEL` | no | `groq` / confirm | Dataset builder only. Must not share a family with primary or comparison |
| `LLM_EMBEDDING_PROVIDER` / `LLM_EMBEDDING_MODEL` | no | `gemini` / confirm | Similar-case retrieval |
| `EMBEDDING_DIMENSIONS` | no | confirm | Must match the Atlas index |
| `GEMINI_API_KEY` | **yes** (secret) | none | |
| `MISTRAL_API_KEY` | no (secret) | none | |
| `GROQ_API_KEY` | no (secret) | none | |

### 3.4 Backend — agent behaviour

| Variable | Req | Default | Description |
|---|---|---|---|
| `AGENT_MAX_ITERATIONS` | no | `10` | Planner loop cap |
| `AGENT_TOKEN_BUDGET` | no | `80000` | Whole-audit token cap |
| `AGENT_TIME_BUDGET_MS` | no | `50000` | Whole-audit time cap |
| `CLASSIFY_CONFIDENCE_THRESHOLD` | no | `0.8` | Below this a Document type is uncertain |
| `AUTO_CLEAR_ENABLED` | no | `false` | Allow auto-clear (Flow §2.10) |
| `AUTO_CLEAR_MIN_CONFIDENCE` | no | `0.9` | Taken from the reliability table once it exists |
| `LOCALE_PACKS` | no | `IN` | Comma-separated enabled locale packs |

The budgets are initial values to be retuned from the first baseline run (V2-M4).

### 3.5 Backend — storage and retention

| Variable | Req | Default | Description |
|---|---|---|---|
| `MONGODB_URI` | **yes** (secret) | none | Includes the database user and password |
| `MONGODB_DB` | no | `freightcheck` | |
| `CASE_INDEX` | no | `memory` (dev) / `atlas` (prod) | Case-index implementation |
| `CASE_INDEX_NAME` | no | `resolved_cases_vec` | Atlas index name |
| `OBJECT_STORE` | no | `local` (dev) / `gcs` (prod) | |
| `OBJECT_STORE_LOCAL_PATH` | no | `./.local_objects` (gitignored) | Development only |
| `GCS_BUCKET` | prod | none | |
| `ORIGINALS_TTL_DAYS` | no | `30` | Default retention; `0` keeps originals only while the audit runs (ADR 0003) |
| `ORIGINALS_TTL_DAYS_REAL` | no | `7` | Retention for `real` sessions |

### 3.6 Backend — jobs

| Variable | Req | Default | Description |
|---|---|---|---|
| `RUNNER_ENABLED` | no | `true` | Run the in-process job loop |
| `RUNNER_POLL_SECONDS` | no | `2` | |
| `JOB_LEASE_SECONDS` | no | `90` | Lease length; renewed every third of it |
| `JOB_MAX_ATTEMPTS` | no | `2` | |
| `STUCK_SESSION_LEASES` | no | `3` | Lease periods of inactivity before a session counts as stuck |

### 3.7 Backend — integrations

| Variable | Req | Default | Description |
|---|---|---|---|
| `ERP_CONNECTOR` | no | `none` | `none`, `mock`, or `erpnext` |
| `ERPNEXT_URL` | when `erpnext` | none | Base URL |
| `ERPNEXT_API_KEY` | when `erpnext` (secret) | none | The integration user's key |
| `ERPNEXT_API_SECRET` | when `erpnext` (secret) | none | |
| `MOCK_ERP_FAILURE_MODE` | no | `none` | `none`, `lookup`, `push`; honoured only when `APP_ENV` is not `production` |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER` | for email | `…`, `993`, none | |
| `IMAP_PASSWORD` | for email (secret) | none | Application-specific password |
| `IMAP_FOLDER`, `IMAP_PROCESSED_FOLDER` | no | `INBOX`, unset | |
| `EMAIL_ALLOWED_SENDERS` | no | empty | Empty rejects everything |
| `EMAIL_REQUIRE_AUTH_RESULTS` | no | `true` | |
| `EMAIL_AUTO_RUN` | no | `true` | |
| `EMAIL_POLL_SECONDS` | no | `60` | |
| `WEBHOOK_MAX_ATTEMPTS` | no | `6` | One first attempt plus five retries |
| `WEBHOOK_TIMEOUT_SECONDS` | no | `10` | |
| `MCP_ENABLED` | no | `true` | Mount `/mcp` |

### 3.8 Backend — observability, demo

| Variable | Req | Default | Description |
|---|---|---|---|
| `LOG_LEVEL` | no | `INFO` | |
| `LOG_FORMAT` | no | `json` in production, `console` locally | |
| `LANGFUSE_PUBLIC_KEY` | no | none | |
| `LANGFUSE_SECRET_KEY` | no (secret) | none | |
| `LANGFUSE_HOST` | no | `https://cloud.langfuse.com` | |
| `DEMO_MODE` | no | `false` | Anonymous read-only access to demo sessions; sample audits replay recorded responses |
| `DEMO_SEED_PATH` | no | `backend/demo/seed` | Seeded sessions and samples |

### 3.9 Frontend

| Variable | Req | Default | Description |
|---|---|---|---|
| `VITE_API_URL` | **yes** | `http://localhost:8000` | Backend base URL; protocol included, no trailing slash |

The frontend holds no secrets. Whether the deployment is in demo mode comes from `/health` at runtime, not from a build variable.

### 3.10 Migrating a v1 `.env`

| v1 variable | v2 |
|---|---|
| `GEMINI_API_KEY` | unchanged |
| `GEMINI_MODEL` | `LLM_PRIMARY_MODEL` (and `LLM_PRIMARY_PROVIDER=gemini`) |
| `GEMINI_MAX_RETRIES` | `LLM_MAX_RETRIES` |
| `AGENT_*` | unchanged names; new defaults (§3.4) |
| `UPLOAD_CACHE_TTL_SECONDS` | removed |
| `LANGCHAIN_TRACING_V2`, `LANGCHAIN_API_KEY`, `LANGCHAIN_PROJECT` | removed; use Langfuse |
| everything else | unchanged |

### 3.11 `.env.example` (backend)

```
# ---- Required ----
MONGODB_URI=mongodb+srv://user:password@cluster.mongodb.net/freightcheck?retryWrites=true&w=majority
GEMINI_API_KEY=your-gemini-api-key
ADMIN_PASSWORD_HASH=generate-with-scripts/hash_password.py
SESSION_SECRET=at-least-32-random-bytes
API_KEY_PEPPER=random-string
SECRET_BOX_KEY=generate-a-fernet-key
INTERNAL_TOKEN=random-string
LLM_PRIMARY_PROVIDER=gemini
LLM_PRIMARY_MODEL=confirm-current-flash-model

# ---- Core ----
APP_ENV=development
ALLOWED_ORIGINS=http://localhost:5173
MAX_FILE_SIZE_MB=10
MAX_FILES_PER_PACKET=6
MAX_PAGES_PER_PACKET=40
MAX_PACKET_MB=40

# ---- Data class and provider declarations (true = blocks real sessions) ----
DATA_CLASS_DEFAULT=synthetic
GEMINI_TRAINS_ON_DATA=true
MISTRAL_TRAINS_ON_DATA=true
GROQ_TRAINS_ON_DATA=true

# ---- Other model roles (optional) ----
LLM_MODE=live
LLM_COMPARISON_PROVIDER=mistral
LLM_COMPARISON_MODEL=
MISTRAL_API_KEY=
LLM_GENERATOR_PROVIDER=groq
LLM_GENERATOR_MODEL=
GROQ_API_KEY=
LLM_EMBEDDING_PROVIDER=gemini
LLM_EMBEDDING_MODEL=
EMBEDDING_DIMENSIONS=

# ---- Agent ----
AGENT_MAX_ITERATIONS=10
AGENT_TOKEN_BUDGET=80000
AGENT_TIME_BUDGET_MS=50000
AUTO_CLEAR_ENABLED=false
LOCALE_PACKS=IN

# ---- Storage ----
MONGODB_DB=freightcheck
CASE_INDEX=memory
OBJECT_STORE=local
ORIGINALS_TTL_DAYS=30
ORIGINALS_TTL_DAYS_REAL=7
# GCS_BUCKET=

# ---- Integrations (optional) ----
ERP_CONNECTOR=none
# ERPNEXT_URL=
# ERPNEXT_API_KEY=
# ERPNEXT_API_SECRET=
# IMAP_HOST=
# IMAP_USER=
# IMAP_PASSWORD=
# EMAIL_ALLOWED_SENDERS=

# ---- Observability and demo ----
LOG_LEVEL=INFO
LOG_FORMAT=console
# LANGFUSE_PUBLIC_KEY=
# LANGFUSE_SECRET_KEY=
DEMO_MODE=false
```

Frontend `.env.example`:

```
VITE_API_URL=http://localhost:8000
```

Client package (`client/`) reads `FREIGHTCHECK_URL` and `FREIGHTCHECK_API_KEY` from the environment only.

### 3.12 `.gitignore` requirements

```
# Python
__pycache__/  *.pyc  .venv/  .mypy_cache/  .ruff_cache/  .pytest_cache/  .coverage  htmlcov/
# Node
node_modules/  dist/  .vite/  playwright-report/  test-results/
# Env and secrets
.env  .env.local  .env.*.local
# Local data
.local_objects/
backend/eval/data/          # generated datasets (manifests and subset lists are committed through exceptions below)
backend/eval/reports/  backend/eval/cache/
backend/eval/data/real/  backend/eval/data/real_format/  backend/eval/data/reviewed/
scratch/  *.log
# IDE / OS
.vscode/  .idea/  .DS_Store  Thumbs.db

!backend/eval/data/v2/manifest.json
!backend/eval/data/v2/comparison_subset.json
!backend/eval/data/v2/smoke_subset.json
!backend/eval/data/v2/REVIEW.md
```

`.env.example` files are committed. Real documents, cassettes recorded from real documents, and consent files are never committed.

---

## 4. Local Development

### 4.1 First-time setup

```bash
# Backend
cd backend
uv venv && source .venv/bin/activate          # Windows: .venv\Scripts\activate
uv sync                                        # includes dev dependencies
cp .env.example .env                           # fill the required variables
python ../scripts/hash_password.py             # prints ADMIN_PASSWORD_HASH

# Frontend (separate terminal)
cd frontend
npm install
cp .env.example .env
npx playwright install                         # once, for E2E

# Optional: MongoDB container instead of Atlas (no vector search; use CASE_INDEX=memory)
docker run -d --name fc-mongo -p 27017:27017 mongo:7
```

### 4.2 Running

```bash
# Terminal 1: backend (the in-process job runner starts with it)
cd backend && uvicorn freightcheck.main:app --reload --port 8000

# Terminal 2: frontend
cd frontend && npm run dev                     # http://localhost:5173
```

### 4.3 Verify

```bash
curl http://localhost:8000/health
# {"status":"ok","mongo":"connected","llm":"configured","object_store":"ok","connector":"none","demo_mode":false,"version":"2.0.0","originals_retention_days":30}
```

`mongo: disconnected`: check `MONGODB_URI`. `llm: not_configured`: check `LLM_PRIMARY_*` and the provider key. `status: degraded`: read the log line that names the component.

### 4.4 Working offline

`LLM_MODE=replay` runs the whole product against recorded responses for the committed fixtures with no keys and no cost. This is also how CI, E2E, and demo mode run. See Testing Spec §3.

### 4.5 Tests, evaluation, dataset

```bash
uv run pytest -m "not live and not erpnext and not atlas"
cd frontend && npm run test && npm run test:e2e
python -m eval.data build --seed 20261216 --out backend/eval/data/v2     # needs the eval image or renderer libraries
python -m eval.run --subset smoke --mode replay
```

### 4.6 Optional ERPNext

```bash
docker compose -f docker-compose.erpnext.yml up -d
python scripts/erpnext_setup.py        # prints the integration API key and secret once
python scripts/erpnext_seed.py --dataset backend/eval/data/v2 --split test --limit 10
# then in backend/.env:  ERP_CONNECTOR=erpnext  ERPNEXT_URL=http://localhost:8080  ERPNEXT_API_KEY=…  ERPNEXT_API_SECRET=…
```

---

## 5. Deployment

### 5.1 Backend on Cloud Run

**`backend/Dockerfile`** (production; no renderer libraries):

```dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN pip install --no-cache-dir uv && uv sync --frozen --no-dev
COPY src ./src
ENV PYTHONPATH=/app/src PYTHONUNBUFFERED=1
EXPOSE 8000
CMD ["uv", "run", "uvicorn", "freightcheck.main:app", "--host", "0.0.0.0", "--port", "8000"]
```

Build and deploy (values are examples; **confirm flags against the current `gcloud` documentation**):

```bash
gcloud builds submit --tag REGION-docker.pkg.dev/PROJECT/freightcheck/api backend/
gcloud run deploy freightcheck-api \
  --image REGION-docker.pkg.dev/PROJECT/freightcheck/api \
  --region REGION \
  --no-cpu-throttling \                       # CPU allocated outside requests so in-process audits finish
  --min-instances 0 --max-instances 3 \
  --memory 2Gi --concurrency 20 --timeout 300 \
  --service-account freightcheck-api@PROJECT.iam.gserviceaccount.com \
  --set-env-vars APP_ENV=production,OBJECT_STORE=gcs,GCS_BUCKET=...,CASE_INDEX=atlas,LOG_FORMAT=json,ALLOWED_ORIGINS=https://<vercel-domain> \
  --set-secrets MONGODB_URI=mongodb-uri:latest,GEMINI_API_KEY=gemini-key:latest,ADMIN_PASSWORD_HASH=...,SESSION_SECRET=...,API_KEY_PEPPER=...,SECRET_BOX_KEY=...,INTERNAL_TOKEN=...
```

**Why `--no-cpu-throttling`**: by default CPU is throttled between requests, which can pause an in-process audit. The scheduler-driven drain endpoint is the safety net (System Design §9.1). **Verify the current behaviour and cost of this setting before deploying.**

**Scheduler** (three HTTP jobs, each sending the header `X-Internal-Token` from a secret):

| Job | Schedule | Target |
|---|---|---|
| Job drain | every 5 minutes | `POST https://<service>/internal/jobs/drain` |
| Mailbox poll | every 5 minutes (only if email intake is enabled) | `POST https://<service>/internal/mailbox/poll` |
| Retention sweep | daily | `POST https://<service>/internal/retention/sweep` |

**Streaming through Cloud Run**: SSE connections are bounded by the request timeout; clients reconnect with `Last-Event-ID` (API Contract §10).

**Demo deployment** (the public portfolio instance): `DEMO_MODE=true`, `LLM_MODE=replay`, `ERP_CONNECTOR=mock`, no keys for providers other than what replay needs (none), seeded sessions loaded from `DEMO_SEED_PATH`, mailbox disabled. It contains only synthetic documents. The owner's private instance (real documents) is a **separate** deployment with `DEMO_MODE=false`.

### 5.2 Frontend on Vercel

**`frontend/vercel.json`**:

```json
{
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "framework": "vite",
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

The rewrite makes client-side routing work on direct URLs.

### 5.3 Deploy flow

1. Merge to `main` with `ci.yml` green.
2. Backend: build and deploy the image (a deploy workflow or the commands above). Cloud Run gates traffic on the health check.
3. Frontend: Vercel builds from `frontend/` automatically.
4. Run the post-deploy checklist.

### 5.4 Post-deploy checklist

- [ ] `GET /health` returns `ok` with `mongo: connected`, `llm: configured`, `object_store: ok`, and the intended `connector` and `demo_mode`.
- [ ] The frontend loads and logs in (or, in the demo instance, shows the seeded shipments without login).
- [ ] A sample audit completes end to end and the report shows source highlights (demo instance: "run a sample audit"; private instance: upload a synthetic fixture packet).
- [ ] Progress streams over SSE through Cloud Run (the live progress view updates), and the polling fallback works when the stream is blocked.
- [ ] Expire a job's lease by hand and call the drain endpoint: the audit resumes and finishes.
- [ ] The three Scheduler jobs show successful runs.
- [ ] An expired test original is removed by the retention sweep and the viewer shows the fallback.
- [ ] `real` data class is refused while `GEMINI_TRAINS_ON_DATA=true` (the data-policy message appears).
- [ ] No secrets in Cloud Run logs (search for key prefixes, the Mongo password, and the admin password).
- [ ] CORS succeeds from the Vercel domain and fails from another origin.
- [ ] An MCP client connects to `/mcp` with a read key and lists six tools; a write call with the read key is refused.
- [ ] A webhook `ping` reaches a test receiver with a valid signature.
- [ ] The metrics page renders the published evaluation run.

---

## 6. Operational Notes

### 6.1 Cloud Run

Scale to zero means the first request after idle pays a cold start (a few seconds). `--no-cpu-throttling` bills for instance time while an instance is alive, including idle time before it scales down. At demo volume this is small; **check the current pricing** and the free allowances before relying on that.

### 6.2 MongoDB Atlas free tier

M0 has 512 MB of storage and no automatic backups. Sessions are tens of KB each; originals are **not** in Mongo, so the limit is not a concern at portfolio scale. Free-tier search index limits are confirmed in §2.4.

### 6.3 Model quotas and cost

Free tiers are rate and day limited. A daily quota error ends an audit as `failed` with the "usage limit reached" message and is never retried (Error Handling §2.2). Evaluation runs are cost-capped (`--max-cost-usd`) and resumable. A typical audit costs a few hundredths of a US cent to a few cents depending on the model; the cost suite measures it.

### 6.4 Retention and privacy

Originals live in the bucket for `ORIGINALS_TTL_DAYS` (7 for real sessions) and are removed by the daily sweep; deletion on request is an admin action. Say so in the README.

### 6.5 Secrets rotation

| Secret | Rotate by |
|---|---|
| Model provider keys | Regenerate at the provider, update Secret Manager, redeploy |
| `ADMIN_PASSWORD_HASH` | Generate a new hash, update, redeploy (existing admin tokens expire within `ADMIN_TOKEN_TTL_HOURS`; changing `SESSION_SECRET` invalidates them at once) |
| API keys | Create a new key, switch the client, revoke the old key |
| `API_KEY_PEPPER` | **Invalidates every API key.** Plan to reissue them |
| `SECRET_BOX_KEY` | Decrypt and re-encrypt webhook secrets with a one-off script, or rotate each webhook's secret afterwards |
| `INTERNAL_TOKEN` | Update the secret and the three Scheduler jobs together |
| ERPNext integration key and secret | Regenerate for the integration user, update |
| Mongo password | New database user, update `MONGODB_URI`, verify health, delete the old user |

---

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `/health` `mongo: disconnected` | URI wrong, IP not allowed, cluster paused | Check the URI and Atlas Network Access |
| `/health` `llm: not_configured` | Missing key or model id | Set `LLM_PRIMARY_*` and the key |
| `/health` `status: degraded` | Indexes failed or the object store is unreachable | Read the named component in the logs |
| Audit fails: "usage limit reached" | Daily quota on the model provider | Wait, or use another key or tier |
| Audit fails: data-policy message | Real session, provider still declared `TRAINS_ON_DATA=true` | Confirm the provider's terms, then change the declaration deliberately |
| `ReplayMissError` in tests or demo | A prompt changed since the cassette was recorded | Re-record the affected cassettes |
| Session stuck in `processing` | Instance recycled mid-audit and the drain job is not running | Check the Scheduler job; call the drain endpoint |
| SSE stops after a few minutes | Request timeout | Expected; the client reconnects with `Last-Event-ID` |
| 401 on every call | Token expired, or the admin password hash changed | Log in again |
| CORS error | `ALLOWED_ORIGINS` missing the frontend origin | Update and redeploy |
| Upload 413 | File or packet over a limit | The message names the limit; adjust the settings or split the packet |
| Vector search returns nothing | Index dimension differs from `EMBEDDING_DIMENSIONS`, or index not created | Recreate the index (§2.4) or set `CASE_INDEX=memory` |
| Email intake does nothing | Empty `EMAIL_ALLOWED_SENDERS`, or auth-results check failing | See `GET /intake/email/status` |
| ERP calls fail with auth errors | Integration key or secret wrong, or role lacks read | Run the connector test; re-run `erpnext_setup.py` |
| Eval renders fail locally | Missing renderer system libraries | Use the eval Docker image |

### Reading logs

Logs are JSON in production. With `gcloud logging read` or the console, filter on `jsonPayload.session_id` or `jsonPayload.job_id`. For real-class sessions logs contain identifiers and counts only (Error Handling §12).

### Reading Mongo state

```bash
use freightcheck
db.audit_sessions.find({ session_id: "…" }).pretty()
db.jobs.find({ session_id: "…" })
db.audit_log.find({ session_id: "…" }).sort({ at: 1 })
```

---

## 8. Going Beyond the MVP

- A custom domain on Vercel and on the Cloud Run service, with the origins updated.
- A static egress address so Atlas Network Access can be restricted.
- A managed queue to replace the Mongo-backed job queue if volume outgrows one instance.
- Per-tenant keys, retention, and connectors (multi-tenancy is a non-goal in v2).
