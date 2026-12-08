import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from app.database import init_db_and_seed
from app.routers import analytics, categories, controllers, lookthrough, mappings, sync
from app.services.sync_service import run_auto_sync_loop

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIST_DIR = BASE_DIR / "frontend" / "dist"
STATIC_DIR = BASE_DIR / "static"


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db_and_seed()
    stop_event = asyncio.Event()
    sync_task = asyncio.create_task(run_auto_sync_loop(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        sync_task.cancel()
        try:
            await sync_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="Beauty Ghostfolio Backend API",
    description=(
        "个人与家庭资产全景分析后端（FastAPI + SQLite / SQLAlchemy 2.0）。\n\n"
        "- **外部只读镜像表** (`gf_*`)：通过 `POST /api/sync/ghostfolio` 按需刷新。\n"
        "- **本地扩展表** (`local_*`)：控制人、账户归属、两级莫兰迪分类树与标的映射严格隔离保护，同步零覆盖。\n"
        "- **全局视角切换**：所有 `/api/analytics/*` 聚合接口统一支持 `controller_id=all|<id>`。"
    ),
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(sync.router)
app.include_router(controllers.router)
app.include_router(categories.router)
app.include_router(mappings.router)
app.include_router(lookthrough.router)
app.include_router(analytics.router)


@app.get("/api/health", tags=["0. 健康检查 (Health)"])
def health_check() -> dict[str, str]:
    return {"status": "ok"}


if (FRONTEND_DIST_DIR / "assets").is_dir():
    app.mount(
        "/assets",
        StaticFiles(directory=str(FRONTEND_DIST_DIR / "assets")),
        name="frontend-assets",
    )
elif STATIC_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/", include_in_schema=False)
async def root():
    dist_index = FRONTEND_DIST_DIR / "index.html"
    if dist_index.is_file():
        return FileResponse(str(dist_index))
    index_file = STATIC_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(str(index_file))
    return RedirectResponse(url="/docs")


@app.get("/{file_path:path}", include_in_schema=False)
async def serve_pwa_and_spa(file_path: str):
    if file_path.startswith("api/"):
        return RedirectResponse(url="/docs")
    if FRONTEND_DIST_DIR.is_dir():
        candidate = (FRONTEND_DIST_DIR / file_path).resolve()
        try:
            candidate.relative_to(FRONTEND_DIST_DIR.resolve())
        except ValueError:
            return RedirectResponse(url="/")
        if candidate.is_file():
            return FileResponse(str(candidate))
        dist_index = FRONTEND_DIST_DIR / "index.html"
        if dist_index.is_file():
            return FileResponse(str(dist_index))
    return RedirectResponse(url="/")
