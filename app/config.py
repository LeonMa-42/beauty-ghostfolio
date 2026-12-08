import os
from pathlib import Path
from typing import Any

import yaml
from pydantic_settings import BaseSettings, SettingsConfigDict


def _load_yaml_overrides() -> dict[str, Any]:
    """Load settings from BEAUTY_CONFIG_FILE, config.local.yaml, or config.yaml."""
    candidates = []
    env_cfg = os.getenv("BEAUTY_CONFIG_FILE")
    if env_cfg:
        candidates.append(Path(env_cfg))
    candidates.extend([Path("config.local.yaml"), Path("config.local.yml"), Path("config.yaml")])

    raw: dict[str, Any] = {}
    for path in candidates:
        if path.is_file():
            with path.open("r", encoding="utf-8") as f:
                loaded = yaml.safe_load(f) or {}
            if isinstance(loaded, dict):
                raw = loaded
            break

    if not raw:
        return {}

    db = raw.get("database") or {}
    gf = raw.get("ghostfolio") or {}
    fy = raw.get("fuyao") or {}
    app_cfg = raw.get("app") or {}

    mapped: dict[str, Any] = {}
    mapping = {
        "db_host": db.get("host"),
        "db_port": db.get("port"),
        "db_name": db.get("dbname"),
        "db_user": db.get("user"),
        "db_password": db.get("password"),
        "ghostfolio_base_url": gf.get("base_url"),
        "ghostfolio_access_token": gf.get("access_token"),
        "fuyao_base_url": fy.get("base_url"),
        "fuyao_api_key": fy.get("api_key"),
        "fuyao_cache_ttl_hours": fy.get("cache_ttl_hours"),
        "app_port": app_cfg.get("port"),
        "sqlite_path": app_cfg.get("sqlite_path"),
        "debug": app_cfg.get("debug"),
        "auto_sync_enabled": app_cfg.get("auto_sync_enabled"),
        "auto_sync_interval_minutes": app_cfg.get("auto_sync_interval_minutes"),
        "auto_sync_on_startup": app_cfg.get("auto_sync_on_startup"),
    }
    for key, val in mapping.items():
        if val is not None and val != "":
            mapped[key] = val
    return mapped


class Settings(BaseSettings):
    """Application settings: env vars > .env > config.local.yaml > defaults."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ghostfolio_base_url: str = "http://127.0.0.1:3333"
    ghostfolio_access_token: str = ""

    db_host: str = "127.0.0.1"
    db_port: int = 5432
    db_name: str = "ghostfoliodb"
    db_user: str = "ghostfoliouser"
    db_password: str = ""

    fuyao_base_url: str = "https://fuyao.aicubes.cn"
    fuyao_api_key: str = ""
    fuyao_cache_ttl_hours: int = 24

    sqlite_path: str = "./data/beauty_ghostfolio.db"
    app_port: int = 8500
    debug: bool = False
    auto_sync_enabled: bool = True
    auto_sync_interval_minutes: int = 30
    auto_sync_on_startup: bool = True


def load_settings() -> Settings:
    yaml_values = _load_yaml_overrides()
    base = Settings()
    # Let explicit environment variables win over YAML, and YAML win over class defaults.
    env_keys = {k.lower() for k in os.environ.keys()}
    merged = base.model_dump()
    for k, v in yaml_values.items():
        if k not in env_keys:
            merged[k] = v
    return Settings(**merged)


settings = load_settings()
