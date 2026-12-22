"""RedPen API. Run with:  uvicorn app.main:app --app-dir backend"""
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from . import config
from .api import ai, jobs, quizzes, results, sheets, system
from .auth import Password
from .database import Base, SessionLocal, engine, upgrade
from .models import User
from .services.runner import mark_interrupted
from .websocket.hub import hub


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    upgrade()
    with SessionLocal() as db:
        if db.scalar(select(User)) is None:
            db.add(User(name="teacher"))
            db.commit()
    mark_interrupted()
    yield


app = FastAPI(title="RedPen", version="1.0", lifespan=lifespan)


@app.middleware("http")
async def same_origin_only(request: Request, call_next):
    """Other websites open in the browser must not be able to change data here."""
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD", "OPTIONS") and origin:
        if urlsplit(origin).netloc != request.headers.get("host"):
            return JSONResponse({"detail": "Cross-site request refused"}, status_code=403)
    return await call_next(request)


app.add_middleware(Password)      # outermost: nothing is served before it

for module in (quizzes, sheets, jobs, results, system, ai):
    app.include_router(module.router)


@app.get("/healthz", include_in_schema=False)
def healthy():
    return {"ok": True}


@app.websocket("/ws")
async def live(ws: WebSocket):
    origin = ws.headers.get("origin")
    if origin and urlsplit(origin).netloc != ws.headers.get("host"):
        await ws.close(code=1008)
        return
    await hub.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(ws)


if config.frontend_dir.exists():
    app.mount("/assets", StaticFiles(directory=config.frontend_dir / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            return JSONResponse({"detail": "Not found"}, status_code=404)
        return FileResponse(config.frontend_dir / "index.html")
