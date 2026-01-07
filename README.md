# FloraCast 3D (Globe Edition)

A modernized version of the app with a **3D globe** view (CesiumJS) while keeping the existing monitoring workflow:
- NASA GIBS imagery layers + opacity + time slider
- Dual-map compare mode
- NDVI/EVI charts + phenology tools
- Weather (NASA POWER) charts
- iNaturalist photo/observation overlays (points + heatmap)
- In-app ML forecast panel
- AI assistant panel (optional; requires your own API key)

**New feature: Plant ID (Conservation)**
Upload a plant/flower photo and get remote identification suggestions using an online API:
- **Pl@ntNet** (default)
- **Plant.id / Kindwise** (optional)

> Plant ID is probabilistic. Use it as a first pass and verify with field guides/experts before acting in a conservation project.

---

## 1) Quick start

### Option A — Full app (recommended: includes Plant ID)
1. Install **Node.js 18+**
2. In the project root, create `.env` from `.env.example` and add your key(s).
3. Start the server:

```bash
cd server
npm install
npm start
```

Open: `http://localhost:5173`

### Option B — Static only (no Plant ID)
Open `public/index.html` directly in a browser.

Some features that depend on requests may be blocked by the browser when opened as a local file. Use the server for best results.

---

## 2) API keys

### Pl@ntNet
Set `PLANTNET_API_KEY` in `.env`.

### Plant.id (Kindwise)
Set `PLANTID_API_KEY` in `.env` (optional).

---

## 3) Notes on the 3D globe

This build uses **CesiumJS via CDN**. Internet access is required to load Cesium and some imagery tiles.

---

## 4) Project structure

- `public/` – Frontend (HTML/CSS/JS)
  - `leaflet-compat-cesium.js` – Leaflet API compatibility layer mapped to Cesium
  - `plantid.js` – Plant ID panel logic
  - `app.js` – Main application logic (existing features)
- `server/` – Express server + proxy endpoints for plant ID

---

## 5) Troubleshooting

- **Globe is blank**: check that your browser allows WebGL and that the Cesium CDN is reachable.
- **Plant ID says "API key not set"**: add the required key in `.env` and restart the server.
- **CORS errors**: run via `npm start` instead of opening the file directly.

