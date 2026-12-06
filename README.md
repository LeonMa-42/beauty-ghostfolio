# Beauty Ghostfolio

Ghostfolio 局域网增强统计看板（Python 全栈：FastAPI + ECharts + SQLite）。

## 核心功能
- **概览与每日盈亏**：基于 Ghostfolio 净值曲线与交易流水计算每日真实盈亏、累计盈亏、胜率与区间最大回撤。
- **资产分布**：支持按账户、账户自定义标签、基金自定义标签、资产类别、币种等维度出图。
- **底层持仓穿透**：自动整合 Ghostfolio 底层持仓（美股 ETF）、同花顺扶摇 API（A 股场内/场外基金）及手动权重配置，合并统计穿透后持仓占比。
- **自定义维度实时出图器**：自由组合统计维度、指标、图表类型（饼图/环形图/柱状图/矩形树图）与标签过滤条件。
- **扁平多标签 & 映射管理**：独立 SQLite 持久化自定义标签、账户/基金打标关系及基金 `thscode` 映射，不修改 Ghostfolio 原数据库。

---

## 配置文件说明（Git 提交与敏感信息隔离）

本项目已通过 `.gitignore` 将所有真实密码、Token 与 API Key 隔离在本地配置文件中，提交 Git 时不会泄露敏感信息。

| 文件 | 是否可提交 Git | 用途 |
| :--- | :---: | :--- |
| `config.example.yaml` | **是** | 配置模板（仅含占位符，用于团队/新环境参考） |
| `.env.example` | **是** | 环境变量模板（可选覆盖方式） |
| `config.local.yaml` | **否（已忽略）** | **实际使用的本地/服务器敏感配置**（数据库密码、Ghostfolio Token、扶摇 API Key） |
| `.env` / `.env.local` | **否（已忽略）** | 可选环境变量文件（优先级高于 YAML） |

> 配置加载优先级：`环境变量` > `.env` > `BEAUTY_CONFIG_FILE` 指定文件 > `config.local.yaml` > 默认值。

---

## 本地开发环境运行与测试

### 1. 准备 Python 环境（推荐 Python 3.11 ~ 3.13，与 Docker `python:3.12` 一致）

> 注意：若本机默认 Python 为 **3.15** 等过新版本，部分依赖（如 `pydantic-core`、`pyyaml`）可能尚未提供预编译 wheel，导致触发本地 C/Rust 编译报错。建议用 `py -0` 查看已安装版本并指定 3.12/3.13 创建虚拟环境。

**Windows (PowerShell):**
```powershell
# 推荐指定 Python 3.12 或 3.13（先删除旧的 .venv）
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

**macOS / Linux:**
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. 准备本地配置文件

如果目录中尚未生成 `config.local.yaml`，请从模板复制并填入真实连接信息：
```bash
cp config.example.yaml config.local.yaml
```
（当前工作区已为你预先生成好 `config.local.yaml`，可直接用于本地联调。）

### 3. 连通性自检（验证 Ghostfolio / PostgreSQL / 扶摇 API）

```bash
python scripts/check_connections.py
```

### 4. 运行单元测试

```bash
python -m unittest discover -s tests -v
```

### 5. 本地热重载启动

```bash
python run.py
```
启动后浏览器访问：`http://127.0.0.1:8500`（修改后端 Python 代码会自动重载，修改 `static/` 前端文件刷新浏览器即可生效）。

---

## 局域网服务器 Docker 部署

1. 将代码拷贝到服务器（如 `192.168.2.2` 的 `/opt/beauty-ghostfolio`），并确保同目录下存在填好真实信息的 `config.local.yaml`。
2. 构建并启动容器：
   ```bash
   docker compose up -d --build
   ```
3. 局域网浏览器免密访问：
   `http://192.168.2.2:8500`
