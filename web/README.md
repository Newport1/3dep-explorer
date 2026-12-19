# In-browser 3DEP Explorer

World map on load. USGS 3DEP coverage and DEM preview run only after you enter 3DEP mode and select a location. LAZ stays at USGS.

```
npm install
npm run dev
```

Browse by dragging and zooming. Search accepts a place name or `lat lon`. Enter **3DEP mode**, then click the map or search again to query coverage for that circle. The terrain view is a downsampled DEM, not a point cloud.

Locations outside USGS 3DEP coverage (United States and territories) show a clear message. Pick another point to continue.

Licensed under AGPL-3.0-or-later. See the repository `LICENSE` file.
