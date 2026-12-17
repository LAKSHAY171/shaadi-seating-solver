# Shaadi Seating Solver

Intelligent wedding guest seating optimisation platform for **400+ guests** built for **WeMakeDevs AWS Winter Hacks 2026**.

## Project Structure

```text
shaadi-seating-solver/
├── backend/
│   ├── app/              # Local FastAPI dev server & Lambda handlers
│   ├── solver/           # OR-Tools CP-SAT solver, baseline, & relaxation logic
│   ├── data_gen/         # Synthetic 30–400+ guest wedding dataset generator
│   └── tests/            # Pytest unit, constraint, infeasibility & benchmark tests
├── frontend/             # React + TypeScript + Vite floor-plan UI
├── infra/                # AWS SAM template & deployment config
├── schemas/              # Canonical JSON Input/Output schemas (source of truth)
├── docs/                 # Architecture & mathematical constraint specifications
└── data/                 # Generated sample datasets (30, 50, 400 guests)
```

## Local Setup (Python 3.11)

```bash
/opt/homebrew/bin/python3.11 -m venv .venv
source .venv/bin/activate
```
