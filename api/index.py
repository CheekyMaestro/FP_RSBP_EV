"""Entry point Vercel (serverless): menjalankan FastAPI dari folder backend.

Web app (frontend-dummy) dan CSV ikut dibundel lewat vercel.json -> includeFiles.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from app.main import app  # noqa: E402,F401
