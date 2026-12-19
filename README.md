# 3DEP Explorer

Lat/lon-first tools for USGS 3DEP coverage checks, small-box LPC pulls, and an in-browser world map with on-demand terrain preview.

USGS 3DEP lidar covers the United States and its territories. Locations outside that coverage return a clear empty result instead of a crash.

## Screenshots

The in-browser explorer opens on a world map, then loads USGS 3DEP coverage and a DEM preview only for a selected location.

**World map on load.** Pan, zoom, and search without requesting 3DEP coverage or DEM tiles.

![World map on load, with no location selected and 3DEP mode off](docs/screenshots/world-map.png)

**US coverage and DEM preview.** In 3DEP mode, a selected US circle shows the LPC coverage card. Preview terrain samples the 3DEP DEM for that area.

![USGS 3DEP coverage card and on-demand DEM preview for the Washington Monument](docs/screenshots/us-coverage-dem-preview.png)

**Out-of-coverage location.** Places outside USGS 3DEP coverage show a notice so another spot can be chosen.

![Out-of-coverage notice for a location in Paris](docs/screenshots/out-of-coverage.png)

## What it does

1. Takes `lat lon` and a radius (`500`, `500m`, `750m`, `2km`).
2. Queries the USGS 3DEP Elevation Index (LPC workunits, MapServer layer 24).
3. Probes the AWS public EPT bucket (`usgs-lidar-public/{workunit}/ept.json`).
4. Prints a coverage card. `--json` dumps the same thing as metadata.
5. `--pull` downloads only the 1 km LPC tiles that touch the circle, clips points to the radius, writes `clip.laz` / `clip.ply` / `preview.png` / `metadata.json`, and packs `viewer/`.
6. If an EPT resource covers the point, the card reports it so a later PDAL install can stream the same box.

EPT is the right *query* API. It is not a complete mirror of 3DEP. Some LPC workunits are published on the National Map tree even when the matching EPT resource is missing. The coverage card reports that gap.

## Install

Python 3.10+. Coverage check is stdlib-only.

```
python3 terrain_get.py 38.8895 -77.0353 --radius 500m
```

Pull extras:

```
pip install -r requirements.txt
python3 terrain_get.py 38.8895 -77.0353 --radius 100m --pull all --out out/sample-100m
```

Then:

```
cd out/sample-100m/viewer
python3 -m http.server 8765
# http://127.0.0.1:8765/
```

## Usage

```
python3 terrain_get.py 38.8895 -77.0353 --radius 750m
python3 terrain_get.py 47.6205 -122.3493 --radius 500m --json
python3 terrain_get.py 40.6892 -74.0445 --radius 2km --pull laz --out out/sample
python3 terrain_get.py --pack-viewer out/sample-100m/clip.laz
```

Default abort is 4 LPC tiles (~200–500 MB each at QL1). Use `--force --max-tiles N` for bigger boxes.

If the point has no 3DEP workunit, the CLI prints a short coverage miss and exits without downloading tiles.

## Self-check

```
python3 check.py
```

## What is not in git

`.gitignore` drops `out/`, `*.laz`, `*.bin`, `*.png`. QL1 tiles are hundreds of MB; regenerate clips with `--pull`.

## In-browser explorer

`web/` is the browser app: a world map on load, an explicit 3DEP mode, lat/lon or place search, LPC coverage card, and a DEM preview. It does not download LAZ.

On load the map is a global view and makes **no** 3DEP coverage, DEM, or point-cloud requests. Enter 3DEP mode, then click or search a location. Only that selected circle is queried. Places outside USGS 3DEP coverage show a friendly message so you can pick another spot.

```
cd web
npm install
npm run dev
```

## License

Copyright (C) 3dep-explorer contributors

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License along with this program. If not, see <https://www.gnu.org/licenses/>.

Because this software can be used over a network, operators of a modified public instance must offer the corresponding source to users of that instance, as required by AGPL section 13.

