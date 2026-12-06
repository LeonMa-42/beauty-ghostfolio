from typing import Any

import httpx

from app.config import settings


class GhostfolioClient:
    """Async HTTP client for Ghostfolio REST API with automatic JWT exchange."""

    def __init__(self) -> None:
        self.base_url = settings.ghostfolio_base_url.rstrip("/")
        self.access_token = settings.ghostfolio_access_token
        self._jwt_token: str | None = None

    async def _authenticate(self, client: httpx.AsyncClient) -> str:
        resp = await client.post(
            f"{self.base_url}/api/v1/auth/anonymous",
            json={"accessToken": self.access_token},
            timeout=20.0,
        )
        resp.raise_for_status()
        data = resp.json()
        token = data.get("authToken")
        if not token:
            raise RuntimeError("Ghostfolio auth response missing authToken")
        self._jwt_token = token
        return token

    async def _request(self, method: str, path: str, params: dict[str, Any] | None = None) -> Any:
        async with httpx.AsyncClient(timeout=30.0) as client:
            if not self._jwt_token:
                await self._authenticate(client)

            headers = {"Authorization": f"Bearer {self._jwt_token}"}
            resp = await client.request(method, f"{self.base_url}{path}", params=params, headers=headers)
            if resp.status_code == 401:
                await self._authenticate(client)
                headers = {"Authorization": f"Bearer {self._jwt_token}"}
                resp = await client.request(method, f"{self.base_url}{path}", params=params, headers=headers)
            resp.raise_for_status()
            return resp.json()

    async def get_holdings(self, range_str: str = "max", accounts: str | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"range": range_str}
        if accounts:
            params["accounts"] = accounts
        return await self._request("GET", "/api/v1/portfolio/holdings", params=params)

    async def get_details(self, accounts: str | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {}
        if accounts:
            params["accounts"] = accounts
        return await self._request("GET", "/api/v1/portfolio/details", params=params)

    async def get_performance(self, range_str: str = "1y", accounts: str | None = None) -> dict[str, Any]:
        params: dict[str, Any] = {"range": range_str}
        if accounts:
            params["accounts"] = accounts
        try:
            return await self._request("GET", "/api/v2/portfolio/performance", params=params)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 404:
                return await self._request("GET", "/api/v1/portfolio/performance", params=params)
            raise

    async def get_accounts(self) -> Any:
        return await self._request("GET", "/api/v1/account")

    async def get_orders(self) -> Any:
        return await self._request("GET", "/api/v1/order")


ghostfolio_client = GhostfolioClient()
