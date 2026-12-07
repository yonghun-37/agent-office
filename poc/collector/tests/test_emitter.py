import json
import queue
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from sdk.emitter import Emitter


class EmitterTests(unittest.TestCase):
    def test_failed_span_posts_matching_steps_and_preserves_exception(self):
        events = queue.Queue()

        class Receiver(BaseHTTPRequestHandler):
            def do_POST(self):
                events.put(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Receiver) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                emitter = Emitter(
                    f"http://127.0.0.1:{server.server_port}/events", "session", "agent"
                )
                with self.assertRaisesRegex(ValueError, "^original error$"):
                    with emitter.span("run", "tool", tool_name="mcp:mes_query"):
                        raise ValueError("original error")
                start, end = [events.get(timeout=2) for _ in range(2)]
            finally:
                server.shutdown()
                worker.join()

        self.assertEqual((start["status"], end["status"]), ("started", "failed"))
        self.assertEqual(start["step_id"], end["step_id"])
        self.assertNotEqual(start["event_id"], end["event_id"])
        self.assertNotIn("original error", json.dumps(end))
