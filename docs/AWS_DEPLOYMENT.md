# AWS Deployment Guide — Shaadi Seating Solver (MVP)

This guide documents how to build, validate, and deploy the Shaadi Seating Solver backend (AWS Lambda container + Amazon API Gateway HTTP API) and frontend (AWS Amplify Hosting) using [infra/template.yaml](../infra/template.yaml), [infra/Dockerfile](../infra/Dockerfile), and [amplify.yml](../amplify.yml).

> **Important:** Do not run `sam deploy` or create AWS resources without explicit approval, authenticated AWS CLI credentials, and a verified target region.

---

## 1. Architecture Overview

- **Frontend:** React + TypeScript + Vite hosted on **AWS Amplify** (`amplify.yml`, `appRoot: frontend`, artifact `frontend/dist`).
- **API:** **Amazon API Gateway HTTP API** (`ShaadiHttpApi`) routing `/api/health`, `/api/sample`, `/api/solve`, and `/api/validate-assignment` with stage throttling (`20` burst, `10` rps).
- **Compute:** **AWS Lambda** (`ShaadiSolverFunction`, `PackageType: Image`, `arm64`, `MemorySize: 3008` MB, `Timeout: 25`s, `ReservedConcurrentExecutions: 5`) wrapping FastAPI with Mangum ([backend/app/lambda_handler.py](../backend/app/lambda_handler.py)).
- **Logging:** CloudWatch Log Group `/aws/lambda/<stack-name>-solver` with `14`-day retention.
- **Persistence:** Browser drafts remain in `localStorage` only; DynamoDB, S3, Bedrock, and Step Functions are **not** used in this MVP.

---

## 2. Local Container Build & Lambda RIE Verification (No AWS Account Required)

Build the `arm64` production image (excludes `pytest`, `httpx`, `uvicorn`, `frontend/`, and `backend/tests/test_*.py`):

```bash
docker build --platform linux/arm64 -f infra/Dockerfile -t shaadi-seating-solver:arm64 .
```

Run locally with the AWS Lambda Runtime Interface Emulator (RIE):

```bash
docker run --rm -p 9001:8080 \
  -e SHAADI_SOLVER_NUM_WORKERS=2 \
  -e SHAADI_MAX_SOLVE_SECONDS=15 \
  shaadi-seating-solver:arm64
```

Verify `/api/health`, `/api/sample?guests=10`, `/api/solve`, and `/api/validate-assignment` against `http://127.0.0.1:9001/2015-03-31/functions/function/invocations` using API Gateway HTTP API v2 event payloads.

---

## 3. SAM Build & Deployment (Approval Checkpoint Required)

### Prerequisites
1. **AWS CLI** and **AWS SAM CLI** installed and authenticated (`aws sts get-caller-identity`).
2. Target AWS region configured (`aws configure get region`), and ECR repository / SAM managed ECR enabled.
3. Explicit approval to deploy and incur potential AWS charges (covered by verified credits/free tier where eligible).

### Validate & Build
```bash
sam validate -t infra/template.yaml
sam build -t infra/template.yaml --use-container
```
*(Ensure Docker builds `linux/arm64` matching `Architectures: [arm64]` in `infra/template.yaml`.)*

### Deploy
```bash
sam deploy --guided \
  --template-file .aws-sam/build/template.yaml \
  --stack-name shaadi-seating-solver \
  --capabilities CAPABILITY_IAM \
  --resolve-image-repos
```

Record the CloudFormation output **`ApiEndpoint`** (e.g., `https://<api-id>.execute-api.<region>.amazonaws.com`).

---

## 4. AWS Amplify Frontend Configuration & CORS

1. Connect the GitHub repository (`main` branch) in **AWS Amplify Hosting**.
2. Amplify automatically uses [amplify.yml](../amplify.yml) (`appRoot: frontend`, `npm ci`, `npm test`, `npm run build`, artifact `frontend/dist`).
3. In Amplify **Environment variables**, set:
   - `VITE_API_BASE_URL` = `<ApiEndpoint>` (no trailing slash).
4. Once Amplify provisions the app domain (`https://<branch>.<app-id>.amplifyapp.com`), re-deploy the SAM stack with the exact origin:
   ```bash
   sam deploy --parameter-overrides CorsAllowOrigin=https://<branch>.<app-id>.amplifyapp.com
   ```
   This updates both API Gateway `CorsConfiguration.AllowOrigins` and Lambda's `SHAADI_CORS_ORIGINS` environment variable.

---

## 5. Required Environment Variables

| Variable | Where Set | Default / Example | Purpose |
|---|---|---|---|
| `SHAADI_SOLVER_NUM_WORKERS` | Lambda (`template.yaml`) | `2` | Server-enforced CP-SAT worker threads (provisional for `3008 MB` / ~`1.7` vCPUs) |
| `SHAADI_MAX_SOLVE_SECONDS` | Lambda (`template.yaml`) | `15` | Server-side CP-SAT budget cap (`~12.5s` wall-clock under `25s` timeout) |
| `SHAADI_CORS_ORIGINS` | Lambda (`template.yaml`) | `!Ref CorsAllowOrigin` | Comma-separated production origins merged with localhost dev origins |
| `SHAADI_MAX_BODY_BYTES` | Lambda (`template.yaml`) | `1048576` | Streaming HTTP request-body size limit (`HTTP 413`) |
| `VITE_API_BASE_URL` | Amplify Build | `""` locally / `<ApiEndpoint>` in prod | Base URL used by `frontend/src/api/client.ts` |

---

## 6. Credit, Cost & Reliability Precautions

- **Concurrency & Throttling:** `ReservedConcurrentExecutions: 5` and API Gateway `ThrottlingBurstLimit: 20` / `ThrottlingRateLimit: 10` prevent runaway CP-SAT invocations.
- **Log Retention:** `ShaadiSolverLogGroup` expires logs after `14` days.
- **Cost & Credits:** Treat pre-deployment cost estimates as provisional; verify regional pricing for Lambda (`arm64`), API Gateway HTTP API, ECR image storage, CloudWatch Logs, and Amplify Hosting, and confirm promotional/Free Plan credit eligibility in **AWS Billing** before deploying.
- **Live Demo Fallback:** Keep the local FastAPI + Vite dev setup ready on `127.0.0.1:5173`, and warm the Lambda endpoint via `GET /api/health` 1–2 minutes before live judging.
