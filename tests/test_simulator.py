import unittest
from unittest.mock import patch

from poc.collector import simulator


class SimulatorTests(unittest.TestCase):
    def story(self, scenario):
        captured = []
        pauses = []
        with patch.object(simulator, "post", side_effect=lambda _, event: captured.append(event)), \
             patch.object(simulator, "sleep", side_effect=pauses.append):
            simulator.simulate_analysis("http://127.0.0.1:8820/events", 1, 0, 1.0, scenario)
        return captured, sum(pauses)

    def test_bond_lift_shows_schema_retry_and_confirmed_and_cleared_bays(self):
        events, duration = self.story("bond_lift")
        self.assertTrue(60 <= duration <= 90)
        parent_tools = [event for event in events if event["role"] == "analyst" and event["step_type"] == "tool"]
        failure = next(index for index, event in enumerate(parent_tools) if event["status"] == "failed")
        self.assertEqual(parent_tools[failure]["tool_kind"], "sql")
        self.assertEqual(parent_tools[failure + 1]["tool_kind"], "catalog")
        self.assertTrue(any(event["tool_kind"] == "sql" and event["status"] == "succeeded"
                            for event in parent_tools[failure + 1:]))
        reports = {event["target_zone"]: event["status"] for event in events if event["step_type"] == "report"}
        self.assertEqual(reports, {"wire_bond": "succeeded", "mold": "failed"})

    def test_stale_data_finishes_without_process_handoff(self):
        events, duration = self.story("stale_data")
        self.assertTrue(60 <= duration <= 90)
        self.assertFalse(any(event["step_type"] == "handoff" for event in events))
        self.assertEqual(events[-1]["artifact"]["title"], "데이터 이상")
        self.assertTrue(any(event.get("artifact", {}).get("metrics", {}).get("freshness_hours", 0) > 24
                            for event in events))
