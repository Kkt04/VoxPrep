import logging
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.api.routes import router
from app.api.routers.admin import router as admin_router
from app.api.routers.interviews import router as interviews_router
from app.api.routers.ml_lab import router as ml_lab_router
from app.api.routers.workspace import router as workspace_router
from app.core.config import get_settings
from app.core.db import Base, SessionLocal, engine
from app.models import entities  # noqa: F401  (register tables)
from app.services.workspace.seed import seed_defaults

logging.basicConfig(level=logging.INFO, format='{"t":"%(asctime)s","lvl":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}')


def create_app() -> FastAPI:
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed_defaults(db)

    app = FastAPI(title="VoxPrep AI API", version="0.2.0")

    try:
        s = get_settings()
        origins = [o.strip() for o in s.cors_origins.split(",") if o.strip()]
        is_dev = s.app_env in ("development", "dev", "local")
    except RuntimeError:
        origins = ["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:3001", "http://127.0.0.1:3001"]
        is_dev = False

    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)(:\d+)?$" if is_dev else None,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(router)
    app.include_router(workspace_router)
    app.include_router(interviews_router)
    app.include_router(ml_lab_router)
    app.include_router(admin_router)

    @app.get("/health")
    def health():
        return {"status": "ok"}

    return app


app = create_app()
