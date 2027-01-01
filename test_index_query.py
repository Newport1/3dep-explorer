"""Mocked tests for USGS 3DEP index error bodies, retries, and coverage misses."""
from __future__ import annotations

import io
import json
import unittest
import urllib.error
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

import terrain_get

WASHINGTON = ["38.8895", "-77.0353", "--radius", "500m"]
NO_COVERAGE = "No USGS 3DEP lidar coverage"
INDEX_ERROR_BODY = {
    "error": {
        "code": 400,
        "message": "Failed to execute query.",
        "details": [],
    }
}
SUCCESS_BODY = {
    "displayFieldName": "workunit",
    "features": [
        {
            "attributes": {
                "workunit": "MD_VA_Sandy_NCR_2014",
                "workunit_id": 123,
                "project": "Sandy_Supplemental_NCR_VA_MD_DC_QL2_LiDAR",
                "project_id": 456,
                "ql": "QL 2",
                "spec": "1.2",
                "horiz_crs": "6347",
                "vert_crs": "5703",
                "geoid": "GEOID12A",
                "collect_start": None,
                "collect_end": None,
                "lpc_category": "LPC",
                "lpc_link": "https://example.test/lpc",
                "metadata_link": "https://example.test/meta",
            }
        }
    ],
}
EMPTY_BODY = {"displayFieldName": "workunit", "features": []}


class FakeResponse:
    def __init__(self, payload, status=200):
        if isinstance(payload, (bytes, bytearray)):
            self._raw = bytes(payload)
        elif isinstance(payload, str):
            self._raw = payload.encode("utf-8")
        else:
            self._raw = json.dumps(payload).encode("utf-8")
        self.status = status

    def read(self, _n=-1):
        data, self._raw = self._raw, b""
        return data

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False


def _url_of(req) -> str:
    return req.full_url if hasattr(req, "full_url") else str(req)


class IndexQueryTests(unittest.TestCase):
    def setUp(self):
        self.sleep_patch = patch("time.sleep")
        self.sleep_patch.start()
        self.addCleanup(self.sleep_patch.stop)

    def _patch_http(self, index_payloads, ept_ok=False):
        remaining = list(index_payloads)

        def fake_urlopen(req, timeout=None):
            url = _url_of(req)
            if "ept.json" in url:
                if ept_ok:
                    return FakeResponse({"srs": "EPSG:3857", "bounds": [0, 0, 0, 1, 1, 1]})
                raise urllib.error.HTTPError(url, 404, "Not Found", hdrs=None, fp=None)
            if not remaining:
                raise AssertionError(f"unexpected extra index request: {url}")
            item = remaining.pop(0)
            if isinstance(item, Exception):
                raise item
            if isinstance(item, tuple):
                status, payload = item
                if status >= 400:
                    raise urllib.error.HTTPError(url, status, "error", hdrs=None, fp=None)
                return FakeResponse(payload, status=status)
            return FakeResponse(item)

        return patch("urllib.request.urlopen", side_effect=fake_urlopen)

    def run_cli(self, argv):
        stdout = io.StringIO()
        stderr = io.StringIO()
        code = 0
        with redirect_stdout(stdout), redirect_stderr(stderr):
            try:
                code = terrain_get.main(argv)
            except SystemExit as exc:
                if isinstance(exc.code, int):
                    code = exc.code
                elif exc.code is None:
                    code = 0
                else:
                    code = 1
                    stderr.write(str(exc.code))
        return code, stdout.getvalue(), stderr.getvalue()

    def test_error_body_then_success_gives_coverage(self):
        with self._patch_http([INDEX_ERROR_BODY, SUCCESS_BODY]):
            code, out, err = self.run_cli(WASHINGTON)
        self.assertEqual(code, 0, err)
        self.assertIn("MD_VA_Sandy_NCR_2014", out)
        self.assertNotIn(NO_COVERAGE, out)
        self.assertNotIn(NO_COVERAGE, err)

    def test_error_body_every_time_exits_with_index_error(self):
        payloads = [INDEX_ERROR_BODY] * 8
        with self._patch_http(payloads):
            code, out, err = self.run_cli(WASHINGTON)
        combined = out + err
        self.assertNotEqual(code, 0)
        self.assertIn("USGS", combined)
        self.assertIn("index", combined.lower())
        self.assertIn("error", combined.lower())
        self.assertIn("try again", combined.lower())
        self.assertNotIn(NO_COVERAGE, combined)

    def test_error_body_every_time_json_path_exits_with_index_error(self):
        payloads = [INDEX_ERROR_BODY] * 8
        with self._patch_http(payloads):
            code, out, err = self.run_cli(WASHINGTON + ["--json"])
        combined = out + err
        self.assertNotEqual(code, 0)
        self.assertIn("try again", combined.lower())
        self.assertNotIn(NO_COVERAGE, combined)
        self.assertNotIn('"workunit": null', out)

    def test_missing_features_key_is_an_index_error(self):
        payloads = [{"displayFieldName": "workunit"}] * 8
        with self._patch_http(payloads):
            code, out, err = self.run_cli(WASHINGTON)
        combined = out + err
        self.assertNotEqual(code, 0)
        self.assertNotIn(NO_COVERAGE, combined)
        self.assertIn("try again", combined.lower())

    def test_empty_features_list_is_no_coverage(self):
        with self._patch_http([EMPTY_BODY]):
            code, out, err = self.run_cli(WASHINGTON)
        self.assertEqual(code, 0, err)
        self.assertIn(NO_COVERAGE, out)

    def test_empty_features_list_json_path_is_no_coverage(self):
        with self._patch_http([EMPTY_BODY]):
            code, out, err = self.run_cli(WASHINGTON + ["--json"])
        self.assertEqual(code, 0, err)
        payload = json.loads(out)
        self.assertIsNone(payload["workunit"])

    def test_normal_success_unchanged(self):
        with self._patch_http([SUCCESS_BODY]):
            code, out, err = self.run_cli(WASHINGTON)
        self.assertEqual(code, 0, err)
        self.assertIn("MD_VA_Sandy_NCR_2014", out)
        self.assertIn("Find 3DEP coverage", out)
        self.assertNotIn(NO_COVERAGE, out)

    def test_normal_success_json_unchanged(self):
        with self._patch_http([SUCCESS_BODY]):
            code, out, err = self.run_cli(WASHINGTON + ["--json"])
        self.assertEqual(code, 0, err)
        payload = json.loads(out)
        self.assertEqual(payload["workunit"]["name"], "MD_VA_Sandy_NCR_2014")
        self.assertEqual(payload["lat"], 38.8895)
        self.assertEqual(payload["lon"], -77.0353)

    def test_http_5xx_then_success_gives_coverage(self):
        with self._patch_http([(503, {"message": "unavailable"}), SUCCESS_BODY]):
            code, out, err = self.run_cli(WASHINGTON)
        self.assertEqual(code, 0, err)
        self.assertIn("MD_VA_Sandy_NCR_2014", out)

    def test_timeout_then_success_gives_coverage(self):
        timeout = urllib.error.URLError(TimeoutError("timed out"))
        with self._patch_http([timeout, SUCCESS_BODY]):
            code, out, err = self.run_cli(WASHINGTON)
        self.assertEqual(code, 0, err)
        self.assertIn("MD_VA_Sandy_NCR_2014", out)

    def test_timeouts_exhausted_exit_with_index_error(self):
        timeout = urllib.error.URLError(TimeoutError("timed out"))
        with self._patch_http([timeout] * 8):
            code, out, err = self.run_cli(WASHINGTON)
        combined = out + err
        self.assertNotEqual(code, 0)
        self.assertNotIn(NO_COVERAGE, combined)
        self.assertIn("try again", combined.lower())


if __name__ == "__main__":
    unittest.main()
