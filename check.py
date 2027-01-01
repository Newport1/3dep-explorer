"""Self-check for the 1 km USNG tile id helper used in USGS LPC filenames."""
import unittest

from terrain_get import usgs_tile_id
from test_index_query import IndexQueryTests

# Public landmarks, independently computed 1 km USNG cells.
assert usgs_tile_id(38.8895, -77.0353) == "18SUJ230060"
print("ok", usgs_tile_id(38.8895, -77.0353))

assert usgs_tile_id(47.6205, -122.3493) == "10TET480740"
print("ok", usgs_tile_id(47.6205, -122.3493))

assert usgs_tile_id(40.6892, -74.0445) == "18TAL800040"
print("ok", usgs_tile_id(40.6892, -74.0445))

suite = unittest.defaultTestLoader.loadTestsFromTestCase(IndexQueryTests)
result = unittest.TextTestRunner(verbosity=2).run(suite)
if not result.wasSuccessful():
    raise SystemExit(1)
