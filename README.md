# Shaadi Seating Solver

Intelligent wedding guest seating optimisation platform for **up to 400 guests**, built for **WeMakeDevs AWS Winter Hacks 2026**.

## Live Demo

- **Frontend (AWS Amplify):** [Shaadi Seating Studio](https://main.d3immsh481egrm.amplifyapp.com/)
- **Backend (API Gateway):** [Health endpoint](https://es4cqqsa38.execute-api.ap-southeast-2.amazonaws.com/api/health)
- **AWS Region:** Asia Pacific (Sydney), `ap-southeast-2`
- **Infrastructure:** AWS SAM, AWS Lambda (ARM64 container), Amazon API Gateway HTTP API, Amazon ECR, AWS CloudWatch Logs, and AWS Amplify Hosting.

The deployed frontend calls the live API through `VITE_API_BASE_URL`. Browser drafts remain local to the browser; there is no cloud database or shared multi-user persistence in this MVP.

## Verified 400-Guest Scenario

The 400-row wedding CSV was uploaded and solved against the deployed API on December 20, 2026:

| Metric | Result |
|---|---:|
| Guests assigned | 400 / 400 |
| Tables | 25 × 16 seats |
| Four-person parties kept together | 100 / 100 |
| Wheelchair-required guests assigned accessibly | 6 / 6 |
| Non-relaxable hard violations | 0 |
| Solver status | `FEASIBLE` |
| Solve time | 15,003.8 ms |
| Soft penalty | 900 (greedy baseline: 1,160) |

`FEASIBLE` means a valid assignment was found; optimality was not proven within the solve budget. The independent assignment validator returned `valid: true`.

For the automated regression fixture, see [backend/tests/fixtures/shaadi_400_guests.csv](backend/tests/fixtures/shaadi_400_guests.csv) and [the 400-guest API test](backend/tests/test_api.py).

## Project Structure

```text
shaadi-seating-solver/
├── backend/
│   ├── app/              # Local FastAPI server (/api/solve, /api/validate-assignment, /api/sample)
│   ├── solver/           # OR-Tools CP-SAT solver, baseline, & independent validator
│   ├── data_gen/         # Synthetic 30–400 guest dataset generator & benchmarks
│   ├── tests/            # Pytest unit, constraint, API, & differential fuzz tests
│   └── requirements.txt  # Python dependencies
├── frontend/             # React + TypeScript + Vite floor-plan UI
├── infra/                # Deployed AWS SAM template & ARM64 Lambda container
├── schemas/              # Canonical JSON Input/Output schemas (source of truth)
└── docs/                 # Architecture & mathematical constraint specifications
```

## Local Setup

### 1. Python Backend (Python 3.11)

```bash
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
```

Run tests:

```bash
python -m pytest -q
```

Start the local FastAPI server:

```bash
uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. React + TypeScript + Vite Frontend (Node 20+)

```bash
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```

Open `http://127.0.0.1:5173/` in your browser. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`.
