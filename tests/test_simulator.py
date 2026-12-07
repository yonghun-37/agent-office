import unittest
from unittest.mock import patch

from agent_office_world import SCENARIOS
from poc.collector import simulator


class SimulatorTests(unittest.TestCase):
    def story(self, scenario):
        captured = []
        pauses = []
        with patch.object(simulator, "post", side_effect=lambda _, event: captured.append(event)), \
             patch.object(simulator, "sleep", side_effect=pauses.append):
            simulator.simulate_analysis("http://127.0.0.1:8820/events", 1, 0, 1.0, scenario)
        return captured, sum(pauses)

    def test_bond_lift_shows_schema_retry(self):
        events, duration = self.story("bond_lift")
        self.assertGreater(duration, 35)
        parent_tools = [event for event in events if event["role"] == "analyst" and event["step_type"] == "tool"]
        failure = next(index for index, event in enumerate(parent_tools) if event["status"] == "failed")
        self.assertEqual(parent_tools[failure]["tool_kind"], "sql")
        self.assertEqual(parent_tools[failure + 1]["tool_kind"], "catalog")
        self.assertTrue(any(event["tool_kind"] == "sql" and event["status"] == "succeeded"
                            for event in parent_tools[failure + 1:]))

    def test_each_scenario_ends_with_the_leaders_verdict(self):
        for scenario, spec in SCENARIOS.items():
            with self.subTest(scenario=scenario):
                events, _ = self.story(scenario)
                self.assertEqual({event["role"] for event in events}, {"analyst"})
                self.assertFalse(any(event["step_type"] in {"handoff", "report"} or event.get("target_zone")
                                     for event in events))
                answer = next(event for event in events if event["step_type"] == "answer"
                              and event["status"] == "succeeded")
                self.assertEqual(answer["stage"], 7)
                self.assertEqual(answer["artifact"]["title"], spec["verdict"])
                self.assertTrue(answer["summary"])
                doc_end = next(i for i, event in enumerate(events)
                               if event.get("tool_kind") == "rag" and event["status"] == "succeeded")
                structure_start = next(i for i, event in enumerate(events)
                                       if event.get("tool_kind") == "structure" and event["status"] == "started")
                self.assertLess(doc_end, structure_start)

    def test_stale_data_compares_fresh_measurements(self):
        events, _ = self.story("stale_data")
        self.assertGreaterEqual(sum(event.get("tool_kind") == "sql" and event["status"] == "succeeded"
                                    for event in events), 2)
        self.assertTrue(any(event.get("artifact", {}).get("metrics", {}).get("freshness_hours", 0) > 24
                            for event in events))
