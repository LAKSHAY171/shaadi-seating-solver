# Shaadi Seating Solver

Intelligent wedding guest seating optimisation platform for **up to 400 guests** built for **WeMakeDevs AWS Winter Hacks 2026**.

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
├── infra/                # AWS SAM template & deployment config (upcoming)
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
