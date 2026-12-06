from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas.analytics import (
    AttributionOut,
    DailyPnlTreemapOut,
    HoldingActivityItemOut,
    MonthlyMatrixOut,
    OverviewKpiOut,
    PerformanceSeriesOut,
    SankeyOut,
    StockLookthroughOut,
    TreemapOut,
)
from app.services import analytics_service

router = APIRouter(prefix="/api/analytics", tags=["5. 多视角全景分析聚合 (Analytics)"])


@router.get(
    "/overview",
    response_model=OverviewKpiOut,
    summary="总览 KPI（含当日净值更新进度与现金占比，支持 controller_id）",
)
def read_overview_kpi(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    db: Session = Depends(get_db),
) -> OverviewKpiOut:
    return analytics_service.get_overview_kpi(db, controller_id=controller_id)


@router.get(
    "/performance",
    response_model=PerformanceSeriesOut,
    summary="历史累计收益率、对比基准、Alpha 与水下回撤序列",
)
async def read_performance_and_drawdown(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    range: str = Query(default="1y", pattern="^(1m|3m|6m|ytd|1y|5y|max)$"),
    benchmark: str = Query(default="000300.SH", description="对比基准代码，如 000300.SH、513650.SH、513100.SH"),
    db: Session = Depends(get_db),
) -> PerformanceSeriesOut:
    return await analytics_service.get_performance_and_drawdown(
        db, controller_id=controller_id, range_str=range, benchmark=benchmark
    )


@router.get(
    "/monthly-matrix",
    response_model=MonthlyMatrixOut,
    summary="月度收益热力矩阵（年份 × 1~12月 + 年度总收益）",
)
def read_monthly_matrix(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    db: Session = Depends(get_db),
) -> MonthlyMatrixOut:
    return analytics_service.get_monthly_matrix(db, controller_id=controller_id)


@router.get(
    "/monthly-activities",
    response_model=list[HoldingActivityItemOut],
    summary="指定年月或全年的交易与分红流水（用于月度热力矩阵复盘抽屉）",
)
def read_monthly_activities(
    year: int = Query(..., ge=2000, le=2100),
    month: int | None = Query(default=None, ge=1, le=12),
    controller_id: str = Query(default="all"),
    db: Session = Depends(get_db),
) -> list[HoldingActivityItemOut]:
    return analytics_service.get_monthly_activities(
        db, year=year, month=month, controller_id=controller_id
    )


@router.get(
    "/attribution",
    response_model=AttributionOut,
    summary="持仓盈亏归因双向条形图数据（支持按金额或收益率排序）",
)
def read_attribution(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    sort_by: str = Query(default="amount", pattern="^(amount|rate)$", description="amount: 按绝对金额, rate: 按收益率"),
    limit: int = Query(default=5, ge=0, description="Top N 盈利与亏损数量，传 0 返回全部"),
    db: Session = Depends(get_db),
) -> AttributionOut:
    return analytics_service.get_attribution(
        db, controller_id=controller_id, sort_by=sort_by, limit=limit
    )


@router.get(
    "/holdings/{symbol:path}/activities",
    response_model=list[HoldingActivityItemOut],
    summary="单只标的买卖点与分红记录下钻",
)
def read_holding_activities(
    symbol: str,
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    db: Session = Depends(get_db),
) -> list[HoldingActivityItemOut]:
    return analytics_service.get_holding_activities(
        db, symbol=symbol, controller_id=controller_id
    )


@router.get(
    "/treemap",
    response_model=TreemapOut,
    summary="两层家庭资产穿透矩形树图（一级分类 → 具体持仓/现金）",
)
def read_treemap(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    db: Session = Depends(get_db),
) -> TreemapOut:
    return analytics_service.get_treemap(db, controller_id=controller_id)


@router.get(
    "/sankey",
    response_model=SankeyOut,
    summary="三层家庭资金流向桑基图（实际控制人 → 账户 → 底层资产分类）",
)
def read_sankey(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    category_level: int = Query(default=1, ge=1, le=2, description="右侧分类粒度：1=一级大类, 2=二级细分"),
    db: Session = Depends(get_db),
) -> SankeyOut:
    return analytics_service.get_sankey(
        db, controller_id=controller_id, category_level=category_level
    )


@router.get(
    "/daily-pnl-treemap",
    response_model=DailyPnlTreemapOut,
    summary="每日盈亏与净值更新状态树图（底层资产大类 → 具体持仓标的，含 updated/pending 状态）",
)
def read_daily_pnl_treemap(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    db: Session = Depends(get_db),
) -> DailyPnlTreemapOut:
    return analytics_service.get_daily_pnl_treemap(db, controller_id=controller_id)


@router.get(
    "/stock-lookthrough",
    response_model=StockLookthroughOut,
    summary="底层股票穿透暴露与覆盖率聚合（直接个股 100% + 基金成分比例合并，含穿透率与前十集中度）",
)
def read_stock_lookthrough(
    controller_id: str = Query(default="all", description="传 all 代表家庭全景，或传具体控制人整数 ID"),
    db: Session = Depends(get_db),
) -> StockLookthroughOut:
    return analytics_service.get_stock_lookthrough(db, controller_id=controller_id)
