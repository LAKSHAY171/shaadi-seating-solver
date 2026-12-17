# Architecture Overview (Pending CTO Sign-off)

- **Frontend:** React + TypeScript + Vite (deployed on AWS Amplify)
- **Backend:** Python 3.11 (FastAPI locally / AWS Lambda via AWS SAM)
- **Solver:** Google OR-Tools CP-SAT (`backend/solver/`)
- **Storage:** Amazon S3 (uploaded CSVs/exports) + Amazon DynamoDB (events, constraints, solutions)
- **API:** Amazon API Gateway (HTTP API)

*Awaiting ChatGPT (CTO) review of `schemas/seating_input.schema.json` and `schemas/seating_output.schema.json`.*
