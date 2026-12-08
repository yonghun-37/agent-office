import json
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from opencode.demo.mcp_demo import app


class DemoMcpTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        latency = patch.dict("os.environ", {"MCP_DEMO_LATENCY": "0"})
        latency.start()
        self.addCleanup(latency.stop)
        self.addCleanup(self.client.close)

    def rpc(self, server, method, params=None):
        return self.client.post(f"/{server}/mcp", json={
            "jsonrpc": "2.0", "id": 12, "method": method, "params": params or {},
        })

    def call(self, server, name, **arguments):
        return self.rpc(server, "tools/call", {"name": name, "arguments": arguments}).json()["result"]

    def result(self, server, name, **arguments):
        result = self.call(server, name, **arguments)
        self.assertFalse(result["isError"], result)
        return json.loads(result["content"][0]["text"])

    def test_initialize_ping_and_notification(self):
        init = self.rpc("catalog", "initialize", {"protocolVersion": "2025-06-18"}).json()
        self.assertEqual(init["id"], 12)
        self.assertEqual(init["result"]["protocolVersion"], "2025-06-18")
        self.assertIn("tools", init["result"]["capabilities"])
        self.assertEqual(self.rpc("catalog", "ping").json()["result"], {})
        notification = self.client.post("/catalog/mcp", json={
            "jsonrpc": "2.0", "method": "notifications/initialized",
        })
        self.assertEqual((notification.status_code, notification.content), (202, b""))
        self.assertEqual(self.client.get("/catalog/mcp").status_code, 405)

    def test_tools_are_discoverable_only_on_their_endpoint(self):
        for server, names in {
            "catalog": {"catalog_search", "catalog_table"},
            "clickhouse": {"clickhouse_query"},
            "docs": {"doc_search"},
        }.items():
            with self.subTest(server=server):
                tools = self.rpc(server, "tools/list").json()["result"]["tools"]
                self.assertEqual({tool["name"] for tool in tools}, names)
                self.assertTrue(all(tool["inputSchema"]["required"] for tool in tools))
        self.assertEqual(self.rpc("docs", "tools/call", {
            "name": "catalog_table",
        }).json()["error"]["code"], -32602)

    def test_catalog_search_and_stale_table_metadata(self):
        matches = self.result("catalog", "catalog_search", query="수율")
        self.assertIn("fab.yield_summary", [table["fqn"] for table in matches["tables"]])
        self.assertEqual(self.result("catalog", "catalog_search", query="nonexistent")["tables"], [])
        table = self.result("catalog", "catalog_table", fqn="fab.anomaly_mart")
        self.assertGreater(table["freshness_hours"], 24)
        self.assertIn("anomaly_code", table["schema"])
        self.assertTrue(table["lineage"])

    def test_query_aggregates_synthetic_rows(self):
        result = self.result("clickhouse", "clickhouse_query", sql=(
            "SELECT 100.0 * sum(pass_units) / sum(tested_units) AS yield_pct "
            "FROM fab.yield_summary WHERE observed_date = '2026-12-08';"
        ))
        self.assertTrue(result["synthetic"])
        self.assertEqual(result["rows"], [{"yield_pct": 99.1}])

    def test_non_select_and_multiple_statements_are_rejected(self):
        for sql in ["DELETE FROM fab.yield_summary", "SELECT 1; DELETE FROM fab.yield_summary"]:
            with self.subTest(sql=sql):
                self.assertTrue(self.call("clickhouse", "clickhouse_query", sql=sql)["isError"])

    def test_doc_search_ranks_related_guides_and_limits_results(self):
        result = self.result("docs", "doc_search", query="이상 코드", top_k=1)
        self.assertEqual([hit["path"] for hit in result["hits"]], ["anomaly-codes.md"])
        self.assertIn("DEMO-YIELD-LOW", result["hits"][0]["text"])
        self.assertTrue(self.call("docs", "doc_search", query="수율", top_k=0)["isError"])

    def test_tool_latency_accepts_fixed_seconds(self):
        with patch.dict("os.environ", {"MCP_DEMO_LATENCY": "0.04"}):
            from time import monotonic
            start = monotonic()
            self.result("catalog", "catalog_search", query="yield")
            self.assertGreaterEqual(monotonic() - start, 0.04)


if __name__ == "__main__":
    unittest.main()
