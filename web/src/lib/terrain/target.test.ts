import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatLatLon, parseTarget } from "./places.ts";
import { inMgrsRange, likelyUs3depRegion, OUT_OF_COVERAGE_MESSAGE } from "./coverage-region.ts";
import { usgsTileId } from "./mgrs.ts";

describe("parseTarget", () => {
  it("parses lat lon pairs", () => {
    assert.deepEqual(parseTarget("38.8895, -77.0353"), { lat: 38.8895, lon: -77.0353 });
    assert.deepEqual(parseTarget("47.6205 -122.3493"), { lat: 47.6205, lon: -122.3493 });
  });

  it("rejects named place aliases", () => {
    assert.equal(parseTarget("some-place-name"), null);
    assert.equal(parseTarget("ghost town"), null);
  });

  it("rejects out-of-range coordinates", () => {
    assert.equal(parseTarget("91, 0"), null);
    assert.equal(parseTarget("0, 181"), null);
  });
});

describe("formatLatLon", () => {
  it("formats hemispheres", () => {
    assert.match(formatLatLon(38.8895, -77.0353), /N/);
    assert.match(formatLatLon(38.8895, -77.0353), /W/);
  });
});

describe("coverage region", () => {
  it("accepts MGRS latitudes used by USGS LPC tiles", () => {
    assert.equal(inMgrsRange(38.8895), true);
    assert.equal(inMgrsRange(-14.3), true);
    assert.equal(inMgrsRange(85), false);
    assert.equal(inMgrsRange(-81), false);
  });

  it("treats well-known US points as inside the coarse 3DEP region", () => {
    assert.equal(likelyUs3depRegion(38.8895, -77.0353), true);
    assert.equal(likelyUs3depRegion(21.3069, -157.8583), true);
    assert.equal(likelyUs3depRegion(61.2181, -149.9003), true);
    assert.equal(likelyUs3depRegion(18.4655, -66.1057), true);
  });

  it("treats overseas points as outside the coarse 3DEP region", () => {
    assert.equal(likelyUs3depRegion(48.8584, 2.2945), false);
    assert.equal(likelyUs3depRegion(-33.8568, 151.2153), false);
    assert.equal(likelyUs3depRegion(35.6762, 139.6503), false);
  });

  it("exposes a friendly out-of-coverage message", () => {
    assert.match(OUT_OF_COVERAGE_MESSAGE, /United States/i);
    assert.match(OUT_OF_COVERAGE_MESSAGE, /another location/i);
  });
});

describe("usgsTileId", () => {
  it("matches public CONUS fixtures", () => {
    assert.equal(usgsTileId(38.8895, -77.0353), "18SUJ230060");
    assert.equal(usgsTileId(47.6205, -122.3493), "10TET480740");
    assert.equal(usgsTileId(40.6892, -74.0445), "18TAL800040");
  });
});
