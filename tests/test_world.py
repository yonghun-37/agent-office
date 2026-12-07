import json
import unittest
from datetime import date, timedelta

from agent_office_world import SCENARIOS, World, artifact_for, make_artifact


class WorldTests(unittest.TestCase):
    def test_date_seed_and_rotation(self):
        day = date(2026, 12, 7)
        worlds = [World(day + timedelta(days=index)) for index in range(5)]
        self.assertEqual({world.scenario["id"] for world in worlds}, set(SCENARIOS))
        for world in worlds:
            twin = World(world.day)
            self.assertEqual(world.clickhouse_query(world.scenario["query"]),
                             twin.clickhouse_query(twin.scenario["query"]))

    def test_every_scenario_links_sql_glossary_docs_and_bom(self):
        for scenario, spec in SCENARIOS.items():
            with self.subTest(scenario=scenario):
                world = World("2026-12-07", scenario)
                lookup = world.glossary_lookup(spec["term"])
                self.assertTrue(lookup["matches"])
                rows = world.clickhouse_query(world.scenario["query"])["rows"]
                self.assertGreater(len(rows), 0)
                mart = world.catalog_table("fab.anomaly_mart")
                daily = world.catalog_table("fab.fdc_alarm_daily")
                self.assertIn("fab.fdc_alarm_daily", mart["lineage"]["upstream"])
                self.assertIn("fab.fdc_trace_raw", daily["lineage"]["upstream"])
                if scenario == "stale_data":
                    self.assertGreater(world.catalog_table("fab.fdc_trace_raw")["freshness_hours"], 24)
                    trace = world.clickhouse_query("SELECT at, loaded_at FROM fab.fdc_trace_raw WHERE at > loaded_at")
                    self.assertEqual(trace["rows"], [])
                    validation = world.clickhouse_query(mart["validation_sql"])
                    self.assertTrue(all(row["value"] <= row["ucl"] for row in validation["rows"]))
                else:
                    root = rows[0]
                    self.assertEqual(root["process"], spec["process"])
                    self.assertEqual(root["failure_mode"], spec["failure_mode"])
                    self.assertGreater(root["value"], root["ucl"])
                    self.assertEqual(world.product_structure(root["failure_mode"])["process"], root["process"])
                    docs = world.doc_search(spec["term"], process=root["process"])["documents"]
                    self.assertTrue(any(doc["section"] == "4M 변경 기록" for doc in docs))
                    self.assertTrue(all(doc["process"] == root["process"] for doc in docs))

    def test_sql_errors_limits_and_scan_metrics(self):
        world = World("2026-12-07", "bond_lift")
        bad = world.clickhouse_query("SELECT drift_pct FROM fab.anomaly_mart")
        self.assertIn("UNKNOWN_IDENTIFIER", bad["error"])
        wide = world.clickhouse_query("SELECT * FROM fab.fdc_trace_raw")
        self.assertIn("warning", wide)
        self.assertEqual(wide["row_count"], 20)
        scoped = world.clickhouse_query("SELECT * FROM fab.fdc_trace_raw WHERE day='2026-12-07'")
        self.assertGreater(wide["rows_scanned"], scoped["rows_scanned"])
        self.assertGreater(wide["elapsed_ms"], scoped["elapsed_ms"])
        self.assertEqual(world.clickhouse_query("SELECT * FROM fab.anomaly_mart WHERE lot_id='missing'")["rows"], [])
        self.assertIn("error", world.clickhouse_query("SELECT * FROM fab.mold_inspect", process="wire_bond"))
        self.assertIn("error", world.clickhouse_query("DELETE FROM fab.anomaly_mart"))
        self.assertIn("error", world.clickhouse_query("SELECT * FROM sqlite_master"))
        valid = world.clickhouse_query("SELECT 'FROM a literal' AS text FROM fab.anomaly_mart LIMIT 1")
        self.assertEqual(valid["rows"], [{"text": "FROM a literal"}])

    def test_bom_resolves_registered_codes_even_without_glossary_aliases(self):
        world = World("2026-12-07")
        for mode, component in (("DIE_CRACK", "die"), ("WIRE_OPEN", "wire"),
                                ("BALL_OPEN", "solder_ball"), ("RETEST_BIN_PCT", "test_socket")):
            self.assertEqual(world.product_structure(mode)["component"], component)

    def test_artifact_limits_and_redacted_sql(self):
        artifact = make_artifact("sql", "가" * 400, items=["가" * 500] * 10,
                                 sql="가" * 500, error="가" * 300)
        self.assertLessEqual(len(json.dumps(artifact, ensure_ascii=False, separators=(",", ":")).encode()), 2048)
        self.assertLessEqual(len(artifact.get("items", [])), 6)
        self.assertLessEqual(len(artifact.get("sql", "")), 300)
        self.assertLessEqual(len(artifact.get("error", "")), 160)
        world = World("2026-12-07")
        for sql in (
            "SELECT * FROM fab.anomaly_mart WHERE lot_id='private-lot'",
            "SELECT * FROM fab.anomaly_mart WHERE lot_id='private-lot' -- private comment",
            "SELECT * FROM fab.anomaly_mart WHERE lot_id='private-lot",
        ):
            public = artifact_for("clickhouse_query", world.clickhouse_query(sql), {"sql": sql})
            self.assertNotIn("private", json.dumps(public))
