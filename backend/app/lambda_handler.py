"""AWS Lambda entrypoint adapting the existing FastAPI app via Mangum."""

from __future__ import annotations

from mangum import Mangum

from backend.app.main import app

handler = Mangum(app, lifespan="off")
