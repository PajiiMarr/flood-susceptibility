import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import * as maplibregl from "maplibre-gl";
// Vite can't resolve MapLibre's worker on its own ("Worker failed to load"),
// which also stops every GeoJSON source (barangays, facilities) from working.
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import * as geotiff from "geotiff";
import proj4 from "proj4";

maplibregl.setWorkerUrl(maplibreWorkerUrl);

proj4.defs("EPSG:32651", "+proj=utm +zone=51 +datum=WGS84 +units=m +no_defs");

// ------------------------------------------------------------------
// Map3D — a MapLibre GL terrain view that mirrors the Leaflet map.
//
// It does NOT fetch any data itself. FloodMap keeps the Leaflet map mounted
// (hidden) so all existing loaders keep working, and passes the results here.
// Raster overlays (FSI raster / QGIS layers) are picked up straight from the
// Leaflet map's ImageOverlay layers, so those files need no changes.
// ------------------------------------------------------------------

const RISK_COLORS = {
  "Very High Risk": "#d73027",
  "High Risk": "#fc8d59",
  "Medium Risk": "#fee090",
  "Low Risk": "#91bfdb",
};

// Fallback only (used if the project DEM GeoTIFF fails to load).
const FALLBACK_DEM_TILES = [
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
];

// ------------------------------------------------------------------
// Project DEM (Zamboanga_DEM.tif) -> Terrarium tiles, generated in-browser
// through a custom MapLibre protocol, so 3D uses the same elevation data
// as the DEM layer in the 2D map.
// ------------------------------------------------------------------
const DEM_MAX_ZOOM = 14;
const TILE = 256;
const GRID = 8; // projection is evaluated on a coarse grid, then interpolated
let DEM_STATE = { url: null, promise: null, dem: null };

function loadDem(url) {
  if (DEM_STATE.url === url && DEM_STATE.promise) return DEM_STATE.promise;
  const p = (async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`DEM HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    const tiff = await geotiff.fromArrayBuffer(buf);
    const image = await tiff.getImage();
    const bbox = image.getBoundingBox(); // UTM 51N metres
    const width = image.getWidth();
    const height = image.getHeight();
    const data = await image.readRasters();
    let noData = null;
    try {
      const nd = image.getGDALNoData ? image.getGDALNoData() : null;
      if (nd !== null && nd !== undefined && !Number.isNaN(Number(nd)))
        noData = Number(nd);
    } catch {}
    const [w, s, e, n] = bbox;
    const corners = [
      proj4("EPSG:32651", "EPSG:4326", [w, s]),
      proj4("EPSG:32651", "EPSG:4326", [e, s]),
      proj4("EPSG:32651", "EPSG:4326", [w, n]),
      proj4("EPSG:32651", "EPSG:4326", [e, n]),
    ];
    const lngs = corners.map((c) => c[0]);
    const lats = corners.map((c) => c[1]);
    const dem = {
      values: data[0],
      width,
      height,
      bbox,
      noData,
      bounds: [
        Math.min(...lngs),
        Math.min(...lats),
        Math.max(...lngs),
        Math.max(...lats),
      ],
    };
    DEM_STATE.dem = dem;
    return dem;
  })();
  DEM_STATE = { url, promise: p, dem: null };
  p.catch(() => {
    DEM_STATE = { url: null, promise: null, dem: null };
  });
  return p;
}

// elevation in metres at a UTM coordinate (bilinear), NaN if no data
function sampleDem(dem, x, y) {
  const { values, width, height, bbox, noData } = dem;
  const [w, s, e, n] = bbox;
  const col = ((x - w) / (e - w)) * width - 0.5;
  const row = ((n - y) / (n - s)) * height - 0.5;
  if (col < -0.5 || row < -0.5 || col > width - 0.5 || row > height - 0.5)
    return NaN;
  const c0 = Math.max(0, Math.min(width - 2, Math.floor(col)));
  const r0 = Math.max(0, Math.min(height - 2, Math.floor(row)));
  const fc = Math.max(0, Math.min(1, col - c0));
  const fr = Math.max(0, Math.min(1, row - r0));
  const i = r0 * width + c0;
  const v00 = values[i];
  const v10 = values[i + 1];
  const v01 = values[i + width];
  const v11 = values[i + width + 1];
  const bad = (v) =>
    v == null || Number.isNaN(v) || v === noData || v < -500 || v > 9000;
  if (bad(v00) || bad(v10) || bad(v01) || bad(v11)) {
    // use nearest valid corner so coastlines don't collapse to holes
    const near = fc < 0.5 ? (fr < 0.5 ? v00 : v01) : fr < 0.5 ? v10 : v11;
    return bad(near) ? NaN : near;
  }
  return (
    v00 * (1 - fc) * (1 - fr) +
    v10 * fc * (1 - fr) +
    v01 * (1 - fc) * fr +
    v11 * fc * fr
  );
}

function tilePointLngLat(z, x, y, px, py) {
  const n = 2 ** z;
  const lng = ((x + px) / n) * 360 - 180;
  const lat =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py)) / n))) * 180) / Math.PI;
  return [lng, lat];
}

async function makeTerrariumTile(dem, z, x, y) {
  // UTM coordinates on a coarse grid; interpolated per pixel
  const ux = new Float64Array((GRID + 1) * (GRID + 1));
  const uy = new Float64Array((GRID + 1) * (GRID + 1));
  for (let j = 0; j <= GRID; j++) {
    for (let i = 0; i <= GRID; i++) {
      const [lng, lat] = tilePointLngLat(z, x, y, i / GRID, j / GRID);
      const [px, py] = proj4("EPSG:4326", "EPSG:32651", [lng, lat]);
      ux[j * (GRID + 1) + i] = px;
      uy[j * (GRID + 1) + i] = py;
    }
  }
  const out = new Uint8ClampedArray(TILE * TILE * 4);
  for (let py = 0; py < TILE; py++) {
    const gj = ((py + 0.5) / TILE) * GRID;
    const j0 = Math.min(GRID - 1, Math.floor(gj));
    const fj = gj - j0;
    for (let px = 0; px < TILE; px++) {
      const gi = ((px + 0.5) / TILE) * GRID;
      const i0 = Math.min(GRID - 1, Math.floor(gi));
      const fi = gi - i0;
      const a = j0 * (GRID + 1) + i0;
      const b = a + 1;
      const c = a + GRID + 1;
      const d = c + 1;
      const X =
        ux[a] * (1 - fi) * (1 - fj) +
        ux[b] * fi * (1 - fj) +
        ux[c] * (1 - fi) * fj +
        ux[d] * fi * fj;
      const Y =
        uy[a] * (1 - fi) * (1 - fj) +
        uy[b] * fi * (1 - fj) +
        uy[c] * (1 - fi) * fj +
        uy[d] * fi * fj;
      let elev = sampleDem(dem, X, Y);
      if (!Number.isFinite(elev)) elev = 0; // sea / outside the DEM
      const v = elev + 32768;
      const o = (py * TILE + px) * 4;
      out[o] = Math.floor(v / 256);
      out[o + 1] = Math.floor(v) % 256;
      out[o + 2] = Math.floor((v - Math.floor(v)) * 256);
      out[o + 3] = 255;
    }
  }
  const img = new ImageData(out, TILE, TILE);
  if (typeof OffscreenCanvas !== "undefined") {
    const oc = new OffscreenCanvas(TILE, TILE);
    oc.getContext("2d").putImageData(img, 0, 0);
    const blob = await oc.convertToBlob({ type: "image/png" });
    return blob.arrayBuffer();
  }
  const cv = document.createElement("canvas");
  cv.width = TILE;
  cv.height = TILE;
  cv.getContext("2d").putImageData(img, 0, 0);
  const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
  return blob.arrayBuffer();
}

let PROTOCOL_REGISTERED = false;
function registerDemProtocol() {
  if (PROTOCOL_REGISTERED) return;
  maplibregl.addProtocol("zcdem", async (params) => {
    const m = /zcdem:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m || !DEM_STATE.dem) throw new Error("DEM not ready");
    const data = await makeTerrariumTile(
      DEM_STATE.dem,
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
    );
    return { data };
  });
  PROTOCOL_REGISTERED = true;
}

const EXTRUDE_METERS = 450; // height of a probability = 1.0 barangay column

const toTiles = (url) =>
  [url.replace("{s}", "a").replace("{r}", "")].filter(Boolean);

const EMPTY_FC = { type: "FeatureCollection", features: [] };

function facilitiesToGeoJSON(facilities, evacCenters) {
  const features = [];
  for (const f of facilities || []) {
    const lat = Number(f.lat);
    const lon = Number(f.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lon, lat] },
      properties: { kind: "poi", name: f.name || "", type: f.type || "" },
      id: features.length,
    });
  }
  for (const c of evacCenters || []) {
    const lat = Number(c.latitude);
    const lon = Number(c.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lon, lat] },
      properties: {
        kind: "evac",
        name: c.name || "",
        type: "Evacuation Center",
      },
      id: features.length,
    });
  }
  return { type: "FeatureCollection", features };
}

export default function Map3D({
  leafletMap, // Leaflet map instance (used for initial view + raster overlays)
  demUrl, // QGIS_LAYER_CONFIGS.dem.path (Zamboanga_DEM.tif)
  baseLayer, // BASE_LAYERS[baseLayer] -> { url, attribution }
  barangayData, // GeoJSON with fsi_risk / fsi_probability in properties
  fsiVisible,
  facilities, // already filtered (visible only), [{lat, lon, name, type}]
  evacCenters, // already filtered, [{latitude, longitude, name}]
  facilityLookup, // (feature.properties) => facility object for the sidebar
  selectedBarangayName,
  onMapClick, // ({lat, lng}) => void
  onBarangayClick, // (name) => void
  onFacilityClick, // (facilityObject) => void
  onViewChange, // ({lat, lng, zoom}) => void  (so 2D can resume here)
  bottomOffset = 0, // px reserved by the mobile peek bar
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const hoverPopupRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [demStatus, setDemStatus] = useState("loading"); // loading | ready | fallback
  const [extrude, setExtrude] = useState(false);
  const [exaggeration, setExaggeration] = useState(1.5);
  const [pitch, setPitch] = useState(60);

  // Keep latest callbacks without re-binding map events.
  const cb = useRef({});
  cb.current = {
    onMapClick,
    onBarangayClick,
    onFacilityClick,
    onViewChange,
    facilityLookup,
  };

  const baseTiles = useMemo(
    () =>
      toTiles(
        baseLayer?.url || "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      ),
    [baseLayer?.url],
  );

  // ---------- create the map once ----------
  useEffect(() => {
    const c = leafletMap?.getCenter?.() || { lat: 7.0736, lng: 122.01 };
    const z = leafletMap?.getZoom?.() ?? 10;

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: [c.lng, c.lat],
      zoom: Math.max(z - 1, 3), // Leaflet 256px zoom -> MapLibre 512px zoom
      pitch: 60,
      bearing: -15,
      maxPitch: 85,
      maxZoom: 18,
      attributionControl: { compact: true },
      style: {
        version: 8,
        glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
        sources: {
          base: {
            type: "raster",
            tiles: baseTiles,
            tileSize: 256,
            maxzoom: 19,
            attribution: baseLayer?.attribution || "",
          },
        },
        layers: [{ id: "base", type: "raster", source: "base" }],
        sky: {
          "sky-color": "#8ec5ff",
          "horizon-color": "#e8f1fb",
          "fog-color": "#e8f1fb",
          "sky-horizon-blend": 0.6,
          "horizon-fog-blend": 0.6,
          "fog-ground-blend": 0.2,
        },
      },
    });
    mapRef.current = map;

    map.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "bottom-right",
    );

    map.on("load", () => {
      // ----- barangays -----
      map.addSource("barangays", { type: "geojson", data: EMPTY_FC });
      map.addLayer({
        id: "brgy-fill",
        type: "fill",
        source: "barangays",
        paint: {
          "fill-color": [
            "match",
            ["get", "fsi_risk"],
            "Very High Risk",
            RISK_COLORS["Very High Risk"],
            "High Risk",
            RISK_COLORS["High Risk"],
            "Medium Risk",
            RISK_COLORS["Medium Risk"],
            RISK_COLORS["Low Risk"],
          ],
          "fill-opacity": 0.55,
        },
      });
      map.addLayer({
        id: "brgy-extrude",
        type: "fill-extrusion",
        source: "barangays",
        layout: { visibility: "none" },
        paint: {
          "fill-extrusion-color": [
            "match",
            ["get", "fsi_risk"],
            "Very High Risk",
            RISK_COLORS["Very High Risk"],
            "High Risk",
            RISK_COLORS["High Risk"],
            "Medium Risk",
            RISK_COLORS["Medium Risk"],
            RISK_COLORS["Low Risk"],
          ],
          "fill-extrusion-opacity": 0.78,
          "fill-extrusion-height": [
            "*",
            EXTRUDE_METERS,
            [
              "coalesce",
              ["get", "fsi_probability"],
              [
                "match",
                ["get", "fsi_risk"],
                "Very High Risk",
                0.9,
                "High Risk",
                0.65,
                "Medium Risk",
                0.4,
                0.15,
              ],
            ],
          ],
          "fill-extrusion-base": 0,
        },
      });
      map.addLayer({
        id: "brgy-line",
        type: "line",
        source: "barangays",
        paint: {
          "line-color": "#ffffff",
          "line-width": 1,
          "line-opacity": 0.85,
        },
      });
      map.addLayer({
        id: "brgy-selected",
        type: "line",
        source: "barangays",
        filter: ["==", ["get", "adm4_name"], ""],
        paint: { "line-color": "#111827", "line-width": 3 },
      });

      // ----- facilities (native clustering) -----
      map.addSource("facilities", {
        type: "geojson",
        data: EMPTY_FC,
        cluster: true,
        clusterRadius: 40,
        clusterMaxZoom: 13,
      });
      map.addLayer({
        id: "fac-cluster",
        type: "circle",
        source: "facilities",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#2563eb",
          "circle-radius": ["step", ["get", "point_count"], 14, 10, 18, 50, 24],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "fac-cluster-count",
        type: "symbol",
        source: "facilities",
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-size": 12,
          "text-font": ["Open Sans Semibold"],
        },
        paint: { "text-color": "#fff" },
      });
      map.addLayer({
        id: "fac-point",
        type: "circle",
        source: "facilities",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": [
            "case",
            ["==", ["get", "kind"], "evac"],
            "#16a34a",
            "#2563eb",
          ],
          "circle-radius": 7,
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        },
      });

      // ----- elevation: project DEM -> terrain + hillshade -----
      const addTerrain = (tiles, maxzoom, bounds, status) => {
        if (!mapRef.current) return;
        map.addSource("dem", {
          type: "raster-dem",
          tiles,
          encoding: "terrarium",
          tileSize: TILE,
          maxzoom,
          ...(bounds ? { bounds } : {}),
        });
        map.addSource("dem-hillshade", {
          type: "raster-dem",
          tiles,
          encoding: "terrarium",
          tileSize: TILE,
          maxzoom,
          ...(bounds ? { bounds } : {}),
        });
        map.addLayer(
          {
            id: "hillshade",
            type: "hillshade",
            source: "dem-hillshade",
            paint: {
              "hillshade-exaggeration": 0.4,
              "hillshade-shadow-color": "#1b2a3a",
            },
          },
          "brgy-fill",
        );
        map.addControl(
          new maplibregl.TerrainControl({ source: "dem", exaggeration: 1.5 }),
          "bottom-right",
        );
        setDemStatus(status);
      };

      (async () => {
        try {
          if (!demUrl)
            throw new Error(
              "no demUrl — Map.jsx must pass demUrl={QGIS_LAYER_CONFIGS.dem.path} and VITE_BLOB_SAS_URL must be set",
            );
          registerDemProtocol();
          const dem = await loadDem(demUrl);
          if (!mapRef.current) return;
          addTerrain(
            ["zcdem://{z}/{x}/{y}"],
            DEM_MAX_ZOOM,
            dem.bounds,
            "ready",
          );
        } catch (err) {
          console.warn("[3D] Project DEM failed, using fallback tiles:", err);
          if (mapRef.current)
            addTerrain(FALLBACK_DEM_TILES, 15, null, "fallback");
        }
      })();

      // ----- interaction -----
      const hoverPopup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 12,
      });
      hoverPopupRef.current = hoverPopup;

      map.on("mousemove", "brgy-fill", (e) => {
        const f = e.features?.[0];
        if (!f) return;
        map.getCanvas().style.cursor = "pointer";
        const p = f.properties || {};
        const prob =
          p.fsi_probability != null && p.fsi_probability !== "null"
            ? `<br>Probability: ${(Number(p.fsi_probability) * 100).toFixed(1)}%`
            : "";
        hoverPopup
          .setLngLat(e.lngLat)
          .setHTML(
            `<strong>${p.adm4_name || ""}</strong><br>FSI: ${p.fsi_risk || "N/A"}${prob}`,
          )
          .addTo(map);
      });
      map.on("mouseleave", "brgy-fill", () => {
        map.getCanvas().style.cursor = "";
        hoverPopup.remove();
      });
      map.on("mouseenter", "fac-point", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "fac-point", () => {
        map.getCanvas().style.cursor = "";
      });

      map.on("click", (e) => {
        // 1) cluster -> zoom in
        const clusters = map.queryRenderedFeatures(e.point, {
          layers: ["fac-cluster"],
        });
        if (clusters.length) {
          const id = clusters[0].properties.cluster_id;
          map
            .getSource("facilities")
            .getClusterExpansionZoom(id)
            .then((zoom) =>
              map.easeTo({
                center: clusters[0].geometry.coordinates,
                zoom: zoom + 0.5,
              }),
            )
            .catch(() => {});
          return;
        }
        // 2) facility -> sidebar
        const pts = map.queryRenderedFeatures(e.point, {
          layers: ["fac-point"],
        });
        if (pts.length) {
          const props = pts[0].properties;
          const facility = cb.current.facilityLookup?.(props);
          if (facility) cb.current.onFacilityClick?.(facility);
          return;
        }
        // 3) anything else -> same behaviour as a Leaflet map click
        cb.current.onMapClick?.({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      });

      map.on("moveend", () => {
        const c2 = map.getCenter();
        cb.current.onViewChange?.({
          lat: c2.lat,
          lng: c2.lng,
          zoom: map.getZoom() + 1,
        });
      });

      setReady(true);
    });

    return () => {
      hoverPopupRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- base layer ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.getSource("base")?.setTiles?.(baseTiles);
  }, [baseTiles, ready]);

  // ---------- barangays ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.getSource("barangays")?.setData(barangayData || EMPTY_FC);
  }, [barangayData, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const show = !!fsiVisible;
    map.setLayoutProperty(
      "brgy-fill",
      "visibility",
      show && !extrude ? "visible" : "none",
    );
    map.setLayoutProperty(
      "brgy-extrude",
      "visibility",
      show && extrude ? "visible" : "none",
    );
    map.setPaintProperty("brgy-line", "line-opacity", show ? 0.85 : 0.25);
  }, [fsiVisible, extrude, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.setFilter("brgy-selected", [
      "==",
      ["get", "adm4_name"],
      selectedBarangayName || "",
    ]);
  }, [selectedBarangayName, ready]);

  // ---------- facilities ----------
  const facilityGeoJSON = useMemo(
    () => facilitiesToGeoJSON(facilities, evacCenters),
    [facilities, evacCenters],
  );
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.getSource("facilities")?.setData(facilityGeoJSON);
  }, [facilityGeoJSON, ready]);

  // ---------- terrain / camera controls ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (demStatus === "loading" || !map.getSource("dem")) return;
    map.setTerrain({ source: "dem", exaggeration });
  }, [exaggeration, ready, demStatus]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (Math.abs(map.getPitch() - pitch) > 0.5)
      map.easeTo({ pitch, duration: 300 });
  }, [pitch, ready]);

  // ---------- follow programmatic Leaflet moves (locate, search, fitBounds) ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !leafletMap) return;
    let last = leafletMap.getCenter();
    let lastZ = leafletMap.getZoom();
    const onMove = () => {
      const c = leafletMap.getCenter();
      const z = leafletMap.getZoom();
      const moved =
        Math.abs(c.lat - last.lat) > 1e-4 ||
        Math.abs(c.lng - last.lng) > 1e-4 ||
        z !== lastZ;
      last = c;
      lastZ = z;
      if (moved)
        map.easeTo({
          center: [c.lng, c.lat],
          zoom: Math.max(z - 1, 3),
          duration: 800,
        });
    };
    leafletMap.on("moveend", onMove);
    return () => leafletMap.off("moveend", onMove);
  }, [leafletMap, ready]);

  // ---------- mirror Leaflet raster overlays (FSI raster, QGIS layers) ----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !leafletMap) return;

    const ids = new Map(); // leaflet layer _leaflet_id -> maplibre id

    const add = (layer) => {
      if (!(layer instanceof L.ImageOverlay)) return;
      const url = layer._url;
      if (!url) return;
      const id = `ov-${L.stamp(layer)}`;
      if (ids.has(L.stamp(layer))) return;
      const b = layer.getBounds();
      const w = b.getWest();
      const s = b.getSouth();
      const e = b.getEast();
      const n = b.getNorth();
      map.addSource(id, {
        type: "image",
        url,
        coordinates: [
          [w, n],
          [e, n],
          [e, s],
          [w, s],
        ],
      });
      map.addLayer(
        {
          id,
          type: "raster",
          source: id,
          paint: {
            "raster-opacity": layer.options?.opacity ?? 0.85,
            "raster-fade-duration": 0,
          },
        },
        "brgy-fill", // draped under the barangay outlines/fills
      );
      ids.set(L.stamp(layer), id);
    };

    const remove = (layer) => {
      const key = L.stamp(layer);
      const id = ids.get(key);
      if (!id) return;
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
      ids.delete(key);
    };

    leafletMap.eachLayer(add);
    const onAdd = (e) => add(e.layer);
    const onRemove = (e) => remove(e.layer);
    leafletMap.on("layeradd", onAdd);
    leafletMap.on("layerremove", onRemove);

    return () => {
      leafletMap.off("layeradd", onAdd);
      leafletMap.off("layerremove", onRemove);
      for (const id of ids.values()) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
      }
    };
  }, [leafletMap, ready]);

  return (
    <div className="map3d-root absolute inset-0" style={{ zIndex: 500 }}>
      <style>{`.map3d-root .maplibregl-ctrl-bottom-right { bottom: ${150 + bottomOffset}px; }`}</style>
      <div ref={containerRef} className="h-full w-full" />

      {/* Compact 3D options, bottom-left above the attribution */}
      <div
        className="absolute z-10 flex w-40 flex-col gap-2 rounded-lg border bg-white/90 p-2 text-xs shadow-md backdrop-blur"
        style={{
          bottom:
            (typeof window !== "undefined" && window.innerWidth < 640
              ? 72
              : 16) + bottomOffset,
          left: 112,
          pointerEvents: "auto",
          fontFamily: "Arial, sans-serif",
        }}
      >
        {demStatus !== "ready" && (
          <div className="rounded bg-amber-100 px-2 py-1 text-amber-900">
            {demStatus === "loading"
              ? "Loading elevation (DEM)…"
              : "DEM failed — using fallback terrain"}
          </div>
        )}
        <label className="flex items-center justify-between gap-3">
          <span>Risk columns</span>
          <input
            type="checkbox"
            checked={extrude}
            onChange={(e) => setExtrude(e.target.checked)}
          />
        </label>
        <label className="flex flex-col gap-0.5">
          <span>Terrain ×{exaggeration.toFixed(1)}</span>
          <input
            type="range"
            min="1"
            max="4"
            step="0.1"
            value={exaggeration}
            onChange={(e) => setExaggeration(Number(e.target.value))}
          />
        </label>
        <label className="flex flex-col gap-0.5">
          <span>Tilt {pitch}°</span>
          <input
            type="range"
            min="0"
            max="80"
            step="1"
            value={pitch}
            onChange={(e) => setPitch(Number(e.target.value))}
          />
        </label>
      </div>
    </div>
  );
}
