import os
from collections.abc import Generator
from datetime import datetime, timezone

from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings


class Base(DeclarativeBase):
    pass


def _make_sqlite_url(sqlite_path: str) -> str:
    abs_path = os.path.abspath(sqlite_path)
    parent = os.path.dirname(abs_path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    return f"sqlite:///{abs_path}"


def create_sqlite_engine(sqlite_path: str | None = None):
    url = _make_sqlite_url(sqlite_path or settings.sqlite_path)
    eng = create_engine(
        url,
        connect_args={"check_same_thread": False},
        future=True,
    )

    @event.listens_for(eng, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    return eng


engine = create_sqlite_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def seed_defaults(db: Session) -> None:
    """Seed built-in controllers, Morandi category template, and common StockAlias mappings ONLY when empty."""
    from app.models.local import AssetCategory, ControllerConfig, StockAlias

    now = _utcnow()

    existing_ctrl = db.scalar(select(ControllerConfig.id).limit(1))
    if existing_ctrl is None:
        db.add_all(
            [
                ControllerConfig(name="本人", color="#5B7A68", sort_order=1, is_builtin=True, created_at=now),
                ControllerConfig(name="配偶", color="#C27D60", sort_order=2, is_builtin=True, created_at=now),
                ControllerConfig(name="家庭共有", color="#4A5D6E", sort_order=3, is_builtin=True, created_at=now),
            ]
        )
        db.flush()

    existing_cat = db.scalar(select(AssetCategory.id).limit(1))
    if existing_cat is None:
        morandi_tree = [
            {
                "name": "权益资产",
                "color": "#5B7A68",
                "target_weight": 50.0,
                "sort_order": 1,
                "is_cash_bucket": False,
                "children": [
                    {"name": "美股宽基", "color": "#5B7A68", "target_weight": 25.0, "sort_order": 1},
                    {"name": "A股红利与宽基", "color": "#6E8B7B", "target_weight": 15.0, "sort_order": 2},
                    {"name": "中概与海外科技", "color": "#849E8F", "target_weight": 10.0, "sort_order": 3},
                ],
            },
            {
                "name": "稳健固收",
                "color": "#4A5D6E",
                "target_weight": 25.0,
                "sort_order": 2,
                "is_cash_bucket": False,
                "children": [
                    {"name": "国内纯债与国债", "color": "#4A5D6E", "target_weight": 15.0, "sort_order": 1},
                    {"name": "美元债与海外固收", "color": "#647687", "target_weight": 10.0, "sort_order": 2},
                ],
            },
            {
                "name": "商品与另类",
                "color": "#D4B483",
                "target_weight": 10.0,
                "sort_order": 3,
                "is_cash_bucket": False,
                "children": [
                    {"name": "黄金", "color": "#D4B483", "target_weight": 10.0, "sort_order": 1},
                ],
            },
            {
                "name": "现金",
                "color": "#C27D60",
                "target_weight": 15.0,
                "sort_order": 4,
                "is_cash_bucket": True,
                "children": [
                    {
                        "name": "活期与货币基金",
                        "color": "#C27D60",
                        "target_weight": 15.0,
                        "sort_order": 1,
                        "is_cash_bucket": True,
                    },
                ],
            },
        ]

        for root_spec in morandi_tree:
            parent = AssetCategory(
                parent_id=None,
                name=root_spec["name"],
                color=root_spec["color"],
                target_weight=root_spec["target_weight"],
                sort_order=root_spec["sort_order"],
                is_cash_bucket=root_spec["is_cash_bucket"],
                created_at=now,
                updated_at=now,
            )
            db.add(parent)
            db.flush()
            for child_spec in root_spec["children"]:
                db.add(
                    AssetCategory(
                        parent_id=parent.id,
                        name=child_spec["name"],
                        color=child_spec["color"],
                        target_weight=child_spec["target_weight"],
                        sort_order=child_spec["sort_order"],
                        is_cash_bucket=bool(child_spec.get("is_cash_bucket", False)),
                        created_at=now,
                        updated_at=now,
                    )
                )

    existing_alias = db.scalar(select(StockAlias.id).limit(1))
    if existing_alias is None:
        default_aliases = [
            # 英伟达 NVIDIA
            ("NVDA", "NVDA", "英伟达"),
            ("NVIDIA CORP", "NVDA", "英伟达"),
            ("NVIDIA CORPORATION", "NVDA", "英伟达"),
            ("英伟达", "NVDA", "英伟达"),
            # 苹果 Apple
            ("AAPL", "AAPL", "苹果"),
            ("APPLE INC", "AAPL", "苹果"),
            ("APPLE", "AAPL", "苹果"),
            ("苹果", "AAPL", "苹果"),
            # 微软 Microsoft
            ("MSFT", "MSFT", "微软"),
            ("MICROSOFT CORP", "MSFT", "微软"),
            ("MICROSOFT CORPORATION", "MSFT", "微软"),
            ("微软", "MSFT", "微软"),
            # 亚马逊 Amazon
            ("AMZN", "AMZN", "亚马逊"),
            ("AMAZON.COM INC", "AMZN", "亚马逊"),
            ("AMAZON COM INC", "AMZN", "亚马逊"),
            ("亚马逊", "AMZN", "亚马逊"),
            # 谷歌 Alphabet (合并 GOOGL / GOOG / Class A & C)
            ("GOOGL", "GOOGL", "谷歌 (Alphabet)"),
            ("GOOG", "GOOGL", "谷歌 (Alphabet)"),
            ("ALPHABET INC CLASS A", "GOOGL", "谷歌 (Alphabet)"),
            ("ALPHABET INC CLASS C", "GOOGL", "谷歌 (Alphabet)"),
            ("ALPHABET INC", "GOOGL", "谷歌 (Alphabet)"),
            ("谷歌-A", "GOOGL", "谷歌 (Alphabet)"),
            ("谷歌-C", "GOOGL", "谷歌 (Alphabet)"),
            ("谷歌", "GOOGL", "谷歌 (Alphabet)"),
            # Meta
            ("META", "META", "Meta"),
            ("META PLATFORMS INC CLASS A", "META", "Meta"),
            ("META PLATFORMS INC", "META", "Meta"),
            ("META PLATFORMS", "META", "Meta"),
            # 博通 Broadcom
            ("AVGO", "AVGO", "博通"),
            ("BROADCOM INC", "AVGO", "博通"),
            ("博通", "AVGO", "博通"),
            # 特斯拉 Tesla
            ("TSLA", "TSLA", "特斯拉"),
            ("TESLA INC", "TSLA", "特斯拉"),
            ("特斯拉", "TSLA", "特斯拉"),
            # 其他常见美股/港股/中概重仓龙头
            ("MU", "MU", "美光科技"),
            ("MICRON TECHNOLOGY INC", "MU", "美光科技"),
            ("AMD", "AMD", "超威半导体 (AMD)"),
            ("ADVANCED MICRO DEVICES INC", "AMD", "超威半导体 (AMD)"),
            ("WMT", "WMT", "沃尔玛"),
            ("WALMART INC", "WMT", "沃尔玛"),
            ("LLY", "LLY", "礼来"),
            ("ELI LILLY AND CO", "LLY", "礼来"),
            ("BRK.B", "BRK.B", "伯克希尔"),
            ("BRK-B", "BRK.B", "伯克希尔"),
            ("BRK_B", "BRK.B", "伯克希尔"),
            ("BERKSHIRE HATHAWAY INC CLASS B", "BRK.B", "伯克希尔"),
            ("COST", "COST", "开市客"),
            ("COSTCO WHOLESALE CORP", "COST", "开市客"),
            ("NFLX", "NFLX", "奈飞"),
            ("NETFLIX INC", "NFLX", "奈飞"),
            ("TSM", "TSM", "台积电"),
            ("TAIWAN SEMICONDUCTOR", "TSM", "台积电"),
            ("00700", "0700.HK", "腾讯控股"),
            ("0700.HK", "0700.HK", "腾讯控股"),
            ("TCEHY", "0700.HK", "腾讯控股"),
            ("腾讯控股", "0700.HK", "腾讯控股"),
            ("09988", "9988.HK", "阿里巴巴"),
            ("9988.HK", "9988.HK", "阿里巴巴"),
            ("BABA", "9988.HK", "阿里巴巴"),
            ("阿里巴巴-W", "9988.HK", "阿里巴巴"),
            ("阿里巴巴", "9988.HK", "阿里巴巴"),
        ]
        for a_key, c_sym, c_name in default_aliases:
            db.add(
                StockAlias(
                    alias_key=a_key.upper(),
                    canonical_symbol=c_sym,
                    canonical_name=c_name,
                    created_at=now,
                )
            )
    db.commit()


def init_db_and_seed(target_engine=None) -> None:
    import app.models  # noqa: F401

    eng = target_engine or engine
    Base.metadata.create_all(bind=eng)
    maker = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    with maker() as db:
        seed_defaults(db)
