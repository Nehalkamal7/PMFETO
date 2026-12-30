"""Vercel Python Serverless ASGI entrypoint for pmfetoai FastAPI backend."""

from __future__ import annotations

import os
import sys
from pathlib import Path

# Ensure services/api root is importable for `app` and `connectors`
_ROOT = str(Path(__file__).resolve().parent.parent)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

# Serverless functions cannot hold an infinite background asyncio loop
os.environ.setdefault("SYNC_SCHEDULER_ENABLED", "false")

from app.main import app  # noqa: E402,F401
