import logging
from fastapi import FastAPI
from app.api.routes import router
from app.core.db import Base, engine
from app.models import entities  # noqa: F401  (register tables)

logging.basicConfig(level=logging.INFO, format='{"t":"%(asctime)s","lvl":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}')


def create_app() -> FastAPI:
    Base.metadata.create_all(engine)
    app = FastAPI(title="VoxPrep AI API", version="0.1.0")
    app.include_router(router)

    @app.get("/health")
    def health():
        return {"status": "ok"}
    return app


app = create_app()
