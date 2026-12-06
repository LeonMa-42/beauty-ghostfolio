import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.database import create_sqlite_engine, init_db_and_seed
from app.main import app
from app.models.local import (
    AccountMeta,
    AssetCategory,
    ControllerConfig,
    FundUnderlyingHolding,
    HoldingCategoryMapping,
    StockAlias,
)
from app.routers import analytics as analytics_router
from app.routers import categories as categories_router
from app.routers import controllers as controllers_router
from app.routers import lookthrough as lookthrough_router
from app.routers import mappings as mappings_router
from app.schemas.local import (
    AccountMetaUpdate,
    CategoryCreate,
    ControllerCreate,
    HoldingMappingUpdate,
)
from app.schemas.lookthrough import LookthroughImportPayload, LookthroughSyncPayload
from app.services.sync_service import sync_ghostfolio_to_sqlite


class BackendDecouplingAndAnalyticsTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        db_file = str(Path(self._tmpdir.name) / "test_beauty.db")
        self.engine = create_sqlite_engine(db_file)
        init_db_and_seed(self.engine)
        self.Session = sessionmaker(bind=self.engine, autoflush=False, autocommit=False, expire_on_commit=False)

    def tearDown(self) -> None:
        self.engine.dispose()
        self._tmpdir.cleanup()

    def test_seed_defaults_and_openapi_schema(self) -> None:
        schema = app.openapi()
        self.assertIn("/api/sync/ghostfolio", schema["paths"])
        self.assertIn("/api/analytics/sankey", schema["paths"])
        self.assertIn("/api/analytics/treemap", schema["paths"])
        self.assertIn("/api/analytics/daily-pnl-treemap", schema["paths"])
        self.assertIn("/api/analytics/stock-lookthrough", schema["paths"])
        self.assertIn("/api/lookthrough/sync", schema["paths"])
        self.assertIn("/api/lookthrough/import", schema["paths"])
        self.assertIn("/api/categories/tree", schema["paths"])

        with self.Session() as db:
            ctrls = list(db.scalars(select(ControllerConfig).order_by(ControllerConfig.sort_order)).all())
            self.assertEqual([c.name for c in ctrls], ["本人", "配偶", "家庭共有"])

            tree = categories_router.get_category_tree(controller_id="all", db=db)
            self.assertEqual(len(tree), 4)
            cash_node = next(n for n in tree if n.name == "现金")
            self.assertTrue(cash_node.is_cash_bucket)

    def test_anti_overwrite_redline_and_analytics_perspectives(self) -> None:
        with self.Session() as db:
            # 1. User customizes local tables BEFORE sync:
            # - Add custom controller "子女"
            child_ctrl = controllers_router.create_controller(
                ControllerCreate(name="子女", color="#D4B483", sort_order=4), db=db
            )
            me_ctrl = db.scalar(select(ControllerConfig).where(ControllerConfig.name == "本人"))
            spouse_ctrl = db.scalar(select(ControllerConfig).where(ControllerConfig.name == "配偶"))

            # - Assign Account A -> 本人, Account B -> 配偶
            controllers_router.upsert_account_meta(
                "acc_a", AccountMetaUpdate(controller_id=me_ctrl.id, alias_name="招商银行"), db=db
            )
            controllers_router.upsert_account_meta(
                "acc_b", AccountMetaUpdate(controller_id=spouse_ctrl.id, alias_name="盈透证券"), db=db
            )

            # - Add custom L2 category & map symbols
            us_eq = db.scalar(select(AssetCategory).where(AssetCategory.name == "美股宽基"))
            custom_cat = categories_router.create_category(
                CategoryCreate(parent_id=us_eq.parent_id, name="纳指专项", color="#5B7A68", target_weight=10.0),
                db=db,
            )
            mappings_router.upsert_holding_mapping(
                "050025", HoldingMappingUpdate(category_id=us_eq.id, notes="标普联接"), db=db
            )
            mappings_router.upsert_holding_mapping(
                "QQQ", HoldingMappingUpdate(category_id=custom_cat.id), db=db
            )

            # 2. Mock Ghostfolio external data and run sync TWICE to verify local tables survive untouched!
            mock_global_details = {
                "accounts": {
                    "acc_a": {"id": "acc_a", "name": "CMB", "currency": "CNY", "balance": 20000, "valueInBaseCurrency": 120000},
                    "acc_b": {"id": "acc_b", "name": "IBKR", "currency": "USD", "balance": 1000, "valueInBaseCurrency": 80000},
                }
            }
            mock_global_perf = {
                "chart": [
                    {"date": "2026-11-01", "totalInvestmentValueWithCurrencyEffect": 190000, "totalInvestment": 170000, "netPerformance": 20000},
                    {"date": "2026-12-01", "totalInvestmentValueWithCurrencyEffect": 200000, "totalInvestment": 170000, "netPerformance": 30000},
                ]
            }

            async def fake_get_details(accounts=None):
                if accounts == "acc_a":
                    return {
                        "summary": {"totalCashInBaseCurrency": 20000, "totalValueInBaseCurrency": 120000, "totalInvestment": 100000, "netPerformanceWithCurrencyEffect": 20000},
                        "holdings": [
                            {
                                "assetProfile": {"symbol": "GF_050025", "name": "博时标普500", "currency": "CNY", "assetClass": "EQUITY", "assetSubClass": "MUTUALFUND"},
                                "quantity": 1000,
                                "marketPrice": 100,
                                "valueInBaseCurrency": 100000,
                                "investment": 80000,
                                "netPerformanceWithCurrencyEffect": 20000,
                            }
                        ],
                    }
                if accounts == "acc_b":
                    return {
                        "summary": {"totalCashInBaseCurrency": 10000, "totalValueInBaseCurrency": 80000, "totalInvestment": 70000, "netPerformanceWithCurrencyEffect": 10000},
                        "holdings": [
                            {
                                "assetProfile": {"symbol": "QQQ", "name": "Invesco QQQ", "currency": "USD", "assetClass": "EQUITY", "assetSubClass": "ETF"},
                                "quantity": 20,
                                "marketPrice": 500,
                                "valueInBaseCurrency": 70000,
                                "investment": 60000,
                                "netPerformanceWithCurrencyEffect": 10000,
                            }
                        ],
                    }
                return mock_global_details

            async def fake_get_perf(range_str="max", accounts=None):
                if accounts == "acc_a":
                    return {
                        "chart": [
                            {"date": "2026-11-01", "totalInvestmentValueWithCurrencyEffect": 115000, "totalInvestment": 100000, "netPerformance": 15000},
                            {"date": "2026-12-01", "totalInvestmentValueWithCurrencyEffect": 120000, "totalInvestment": 100000, "netPerformance": 20000},
                        ]
                    }
                if accounts == "acc_b":
                    return {
                        "chart": [
                            {"date": "2026-11-01", "totalInvestmentValueWithCurrencyEffect": 75000, "totalInvestment": 70000, "netPerformance": 5000},
                            {"date": "2026-12-01", "totalInvestmentValueWithCurrencyEffect": 80000, "totalInvestment": 70000, "netPerformance": 10000},
                        ]
                    }
                return mock_global_perf

            with (
                patch("app.services.sync_service.ghostfolio_client.get_details", new=AsyncMock(side_effect=fake_get_details)),
                patch("app.services.sync_service.ghostfolio_client.get_performance", new=AsyncMock(side_effect=fake_get_perf)),
                patch("app.services.sync_service.fetch_accounts_from_db", return_value=[]),
                patch("app.services.sync_service.fetch_orders_from_db", return_value=[]),
                patch("app.services.sync_service.fetch_symbol_profiles_from_db", return_value={}),
                patch("app.services.sync_service.fetch_latest_market_dates_from_db", return_value={"GF_050025": "2026-12-04", "QQQ": "2026-12-04"}),
            ):
                res1 = asyncio.run(sync_ghostfolio_to_sqlite(db))
                res2 = asyncio.run(sync_ghostfolio_to_sqlite(db))

            self.assertEqual(res2.accounts_synced, 2)
            self.assertEqual(res2.holdings_synced, 2)
            self.assertEqual(res2.unassigned_account_count, 0)
            self.assertEqual(res2.unmapped_symbol_count, 0)  # 050025 matches GF_050025!

            # Verify REDLINE: local tables were NOT touched or wiped
            self.assertIsNotNone(db.get(ControllerConfig, child_ctrl.id))
            self.assertEqual(db.get(AccountMeta, "acc_a").alias_name, "招商银行")
            self.assertIsNotNone(db.get(AssetCategory, custom_cat.id))
            self.assertEqual(db.get(HoldingCategoryMapping, "050025").notes, "标普联接")

            # 3. Verify perspective filtering ('all' vs me_ctrl.id)
            ov_all = analytics_router.read_overview_kpi(controller_id="all", db=db)
            self.assertEqual(ov_all.total_net_worth, 200000.0)
            self.assertEqual(ov_all.total_cash_value, 30000.0)
            self.assertEqual(ov_all.nav_freshness_label, "2/2")

            ov_me = analytics_router.read_overview_kpi(controller_id=str(me_ctrl.id), db=db)
            self.assertEqual(ov_me.total_net_worth, 120000.0)
            self.assertEqual(ov_me.total_cash_value, 20000.0)

            # 4. Verify Treemap routes cash to "现金" category automatically
            tm_all = analytics_router.read_treemap(controller_id="all", db=db)
            group_names = {g.name: g.value for g in tm_all.groups}
            self.assertEqual(group_names["权益资产"], 170000.0)
            self.assertEqual(group_names["现金"], 30000.0)

            # 5. Verify 3-layer Sankey (Controller -> Account -> AssetCategory)
            sk_all = analytics_router.read_sankey(controller_id="all", category_level=1, db=db)
            layers = {n.layer for n in sk_all.nodes}
            self.assertEqual(layers, {0, 1, 2})
            self.assertEqual(sk_all.total_value, 200000.0)

            # 6. Verify Monthly Matrix & Attribution
            with patch("app.services.analytics_service.fetch_monthly_symbol_changes_from_db", return_value={}):
                mat = analytics_router.read_monthly_matrix(controller_id="all", db=db)
            self.assertEqual(len(mat.rows), 1)
            attr = analytics_router.read_attribution(controller_id="all", sort_by="amount", limit=5, db=db)
            self.assertEqual(len(attr.winners), 2)

    def test_daily_pnl_treemap_and_stock_lookthrough_with_redline(self) -> None:
        with self.Session() as db:
            me_ctrl = db.scalar(select(ControllerConfig).where(ControllerConfig.name == "本人"))
            spouse_ctrl = db.scalar(select(ControllerConfig).where(ControllerConfig.name == "配偶"))
            controllers_router.upsert_account_meta("acc_a", AccountMetaUpdate(controller_id=me_ctrl.id), db=db)
            controllers_router.upsert_account_meta("acc_b", AccountMetaUpdate(controller_id=spouse_ctrl.id), db=db)

            # Import manual CSV underlying holdings BEFORE Ghostfolio sync to verify anti-overwrite redline
            lookthrough_router.import_underlying_holdings(
                LookthroughImportPayload(
                    fund_symbol="050025",
                    report_date="2026-09-30",
                    csv_text="stock_symbol,stock_name,weight\nNVDA.O,英伟达,8.0\nAAPL,苹果,7.0\n",
                ),
                db=db,
            )
            lookthrough_router.import_underlying_holdings(
                LookthroughImportPayload(
                    fund_symbol="QQQ",
                    report_date="2026-09-30",
                    csv_text="NVIDIA Corp,NVIDIA Corp,10.0\nMSFT,微软,8.0\n",
                ),
                db=db,
            )

            async def fake_details(accounts=None):
                if accounts == "acc_a":
                    return {
                        "summary": {"totalCashInBaseCurrency": 0, "totalValueInBaseCurrency": 100000, "totalInvestment": 90000, "netPerformanceWithCurrencyEffect": 10000},
                        "holdings": [
                            {
                                "assetProfile": {"symbol": "GF_050025", "name": "博时标普500", "currency": "CNY", "assetClass": "EQUITY", "assetSubClass": "ETF"},
                                "quantity": 1000,
                                "marketPrice": 100,
                                "valueInBaseCurrency": 100000,
                                "investment": 90000,
                                "netPerformanceWithCurrencyEffect": 10000,
                            },
                            {
                                "assetProfile": {"symbol": "GF_270042", "name": "广发纳斯达克100", "currency": "CNY", "assetClass": "EQUITY", "assetSubClass": "ETF"},
                                "quantity": 500,
                                "marketPrice": 100,
                                "valueInBaseCurrency": 50000,
                                "investment": 45000,
                                "netPerformanceWithCurrencyEffect": 5000,
                            },
                        ],
                    }
                if accounts == "acc_b":
                    return {
                        "summary": {"totalCashInBaseCurrency": 0, "totalValueInBaseCurrency": 150000, "totalInvestment": 120000, "netPerformanceWithCurrencyEffect": 30000},
                        "holdings": [
                            {
                                "assetProfile": {"symbol": "QQQ", "name": "Invesco QQQ", "currency": "USD", "assetClass": "EQUITY", "assetSubClass": "ETF"},
                                "quantity": 100,
                                "marketPrice": 1000,
                                "valueInBaseCurrency": 100000,
                                "investment": 80000,
                                "netPerformanceWithCurrencyEffect": 20000,
                            },
                            {
                                "assetProfile": {"symbol": "NVDA", "name": "NVIDIA Corporation", "currency": "USD", "assetClass": "EQUITY", "assetSubClass": "STOCK"},
                                "quantity": 50,
                                "marketPrice": 1000,
                                "valueInBaseCurrency": 50000,
                                "investment": 40000,
                                "netPerformanceWithCurrencyEffect": 10000,
                            },
                        ],
                    }
                return {
                    "accounts": {
                        "acc_a": {"id": "acc_a", "name": "支付宝", "currency": "CNY", "valueInBaseCurrency": 100000},
                        "acc_b": {"id": "acc_b", "name": "IBKR", "currency": "USD", "valueInBaseCurrency": 150000},
                    }
                }

            with (
                patch("app.services.sync_service.ghostfolio_client.get_details", new=AsyncMock(side_effect=fake_details)),
                patch("app.services.sync_service.ghostfolio_client.get_performance", new=AsyncMock(return_value={"chart": []})),
                patch("app.services.sync_service.fetch_accounts_from_db", return_value=[]),
                patch("app.services.sync_service.fetch_orders_from_db", return_value=[]),
                patch("app.services.sync_service.fetch_symbol_profiles_from_db", return_value={}),
                patch(
                    "app.services.sync_service.fetch_latest_market_dates_from_db",
                    return_value={
                        "GF_050025": "2026-12-03",
                        "GF_270042": "2026-12-02",
                        "QQQ": "2026-12-04",
                        "NVDA": "2026-12-04",
                    },
                ),
            ):
                asyncio.run(sync_ghostfolio_to_sqlite(db))

            # Verify FundUnderlyingHolding & StockAlias survived Ghostfolio sync untouched!
            self.assertEqual(
                len(db.scalars(select(FundUnderlyingHolding)).all()),
                4,
            )
            self.assertGreater(len(db.scalars(select(StockAlias)).all()), 10)

            # Verify manual holdings are protected during lookthrough sync (overwrite_manual=False)
            with (
                patch("app.services.lookthrough_service.fetch_symbol_profiles_from_db", return_value={}),
                patch("app.services.lookthrough_service.fuyao_client.fetch_fund_portfolio_holdings", new=AsyncMock(return_value=[])),
                patch("app.services.lookthrough_service._try_fetch_via_eastmoney_http", new=AsyncMock(return_value=([], ""))),
            ):
                lt_sync = asyncio.run(
                    lookthrough_router.trigger_lookthrough_sync(LookthroughSyncPayload(overwrite_manual=False), db=db)
                )
            self.assertEqual(lt_sync.skipped_manual_funds, 2)

            # Verify Daily PnL Treemap:
            # - QQQ & NVDA updated on 2026-12-04 (T+0)
            # - GF_050025 (QDII T-1) on 2026-12-03 is ALSO updated!
            # - GF_270042 (QDII T-1) stuck on 2026-12-02 (< 2026-12-03) is pending!
            fake_quotes = {
                "GF_050025": {"latest_date": "2026-12-03", "latest_price": 100.0, "prev_date": "2026-12-02", "prev_price": 99.0},
                "GF_270042": {"latest_date": "2026-12-02", "latest_price": 100.0, "prev_date": "2026-12-01", "prev_price": 98.0},
                "QQQ": {"latest_date": "2026-12-04", "latest_price": 1000.0, "prev_date": "2026-12-03", "prev_price": 980.0},
                "NVDA": {"latest_date": "2026-12-04", "latest_price": 1000.0, "prev_date": "2026-12-03", "prev_price": 1050.0},
            }
            with patch("app.services.analytics_service.fetch_latest_two_quotes_from_db", return_value=fake_quotes):
                pnl_tm = analytics_router.read_daily_pnl_treemap(controller_id="all", db=db)

            self.assertEqual(pnl_tm.reference_date, "2026-12-04")
            self.assertEqual(pnl_tm.freshness_label, "3/4")
            leaves = {lf.symbol: lf for g in pnl_tm.groups for lf in g.children}
            self.assertEqual(leaves["GF_050025"].nav_status, "updated")
            self.assertTrue(leaves["GF_050025"].is_t1_qdii)
            self.assertGreater(leaves["GF_050025"].daily_pnl_amount, 0.0)
            self.assertEqual(leaves["GF_270042"].nav_status, "pending")
            self.assertEqual(leaves["GF_270042"].daily_pnl_amount, 0.0)
            self.assertEqual(leaves["QQQ"].nav_status, "updated")
            self.assertGreater(leaves["QQQ"].daily_pnl_amount, 0.0)
            self.assertEqual(leaves["NVDA"].nav_status, "updated")
            self.assertLess(leaves["NVDA"].daily_pnl_amount, 0.0)

            # Verify Stock Look-Through across all controllers:
            # NVDA total = 50000 (direct) + 100000*10% (QQQ) + 100000*8% (050025) = 68000!
            st_all = analytics_router.read_stock_lookthrough(controller_id="all", db=db)
            nvda_item = next(i for i in st_all.items if i.stock_symbol == "NVDA")
            self.assertEqual(nvda_item.total_exposure_value, 68000.0)
            self.assertEqual(len(nvda_item.sources), 3)
            # Penetrated = 15000 (050025: 15%) + 18000 (QQQ: 18%) + 50000 (NVDA: 100%) + 0 (270042: 0%) = 83000 / 300000 = 27.67%
            self.assertEqual(st_all.penetrated_equity_value, 83000.0)
            self.assertEqual(st_all.penetration_rate, 27.67)

            # Verify Stock Look-Through filtered to me_ctrl ('acc_a' only -> only GF_050025):
            st_me = analytics_router.read_stock_lookthrough(controller_id=str(me_ctrl.id), db=db)
            nvda_me = next(i for i in st_me.items if i.stock_symbol == "NVDA")
            self.assertEqual(nvda_me.total_exposure_value, 8000.0)
            self.assertEqual(len(nvda_me.sources), 1)


if __name__ == "__main__":
    unittest.main()
