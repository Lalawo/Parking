import unittest

import engine


class EngineHealthTests(unittest.TestCase):
    def setUp(self):
        engine.update_status(
            state="starting",
            detail="Loading CPU recognition models",
            lastFrameAt=None,
            lastInferenceAt=None,
            lastError=None,
        )

    def test_connected_stream_is_not_ready_until_inference_succeeds(self):
        engine.update_status(
            state="degraded",
            detail="RTSP stream connected; waiting for the first successful CPU inference",
        )

        before_inference = engine.health_payload()
        self.assertFalse(before_inference["ready"])
        self.assertEqual(before_inference["recognitionEngine"], "degraded")

        engine.mark_inference_ready("2026-10-30T12:00:00+00:00")

        after_inference = engine.health_payload()
        self.assertTrue(after_inference["ready"])
        self.assertEqual(after_inference["recognitionEngine"], "ready")
        self.assertEqual(after_inference["lastInferenceAt"], "2026-10-30T12:00:00+00:00")

    def test_unavailable_camera_never_reports_recognition_ready(self):
        engine.update_status(
            state="camera_unavailable",
            detail="Could not open the configured RTSP stream",
        )

        health = engine.health_payload()
        self.assertFalse(health["ready"])
        self.assertEqual(health["recognitionEngine"], "camera_unavailable")


if __name__ == "__main__":
    unittest.main()
