import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import axios from 'axios';
import FormData from 'form-data';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ---------------------------------------------------------
// Env loading (robust)
// ---------------------------------------------------------
const ENV = {
  loadedFrom: null,
  tried: []
};

function tryLoadEnv(p) {
  ENV.tried.push(p);
  try {
    if (fs.existsSync(p)) {
      dotenv.config({ path: p });
      ENV.loadedFrom = p;
      return true;
    }
  } catch (_) {}
  return false;
}

// Prefer project-root .env, but accept common variants.
const candidates = [
  path.join(__dirname, '..', '.env'),
  path.join(__dirname, '..', '.env.local'),
  path.join(__dirname, '..', '.env.example'), // helpful fallback if user edited example by mistake
  path.join(__dirname, '.env'),
  path.join(process.cwd(), '.env'),
  path.join(process.cwd(), '.env.local')
];

for (const p of candidates) {
  if (tryLoadEnv(p)) break;
}

// ---------------------------------------------------------
// Server setup
// ---------------------------------------------------------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 } // 12MB
});

const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir));

// Simple health check + env diagnostics (never returns secrets)
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    env: {
      loadedFrom: ENV.loadedFrom,
      tried: ENV.tried,
      hasPlantNetKey: Boolean(process.env.PLANTNET_API_KEY),
      hasPlantIdKey: Boolean(process.env.PLANTID_API_KEY)
    }
  });
});

// ---------------------------------------------------------
// Helpers
// ---------------------------------------------------------
function plantnetUrl({ project, key }) {
  return `https://my-api.plantnet.org/v2/identify/${encodeURIComponent(project)}?api-key=${encodeURIComponent(key)}&lang=en&include-related-images=false&no-reject=true&nb-results=10`;
}

function normalizePlantNetResults(data) {
  const results = (data?.results || []).map((it) => ({
    score: it.score,
    scientificName: it?.species?.scientificName || it?.species?.scientificNameWithoutAuthor || null,
    scientificNameWithoutAuthor: it?.species?.scientificNameWithoutAuthor || null,
    commonNames: it?.species?.commonNames || [],
    genus: it?.species?.genus?.scientificNameWithoutAuthor || it?.species?.genus?.scientificName || null,
    family: it?.species?.family?.scientificNameWithoutAuthor || it?.species?.family?.scientificName || null,
    gbifId: it?.gbif?.id || null,
    powoId: it?.powo?.id || null
  }));
  return { results, raw: { bestMatch: data?.bestMatch || null } };
}

function normalizePlantIdResults(data) {
  const suggestions = data?.result?.classification?.suggestions || [];
  const results = suggestions.map((s) => ({
    score: s.probability,
    scientificName: s.name,
    commonNames: s?.details?.common_names || [],
    genus: s?.details?.taxonomy?.genus || null,
    family: s?.details?.taxonomy?.family || null,
    note: s?.details?.url || null
  }));
  return { results, raw: { isPlant: data?.result?.is_plant || null } };
}

function safeErr(e) {
  const payload = e?.response?.data;
  if (payload && typeof payload === 'object') return JSON.stringify(payload);
  return e?.message || 'Unknown error';
}

// ---------------------------------------------------------
// Plant identification (upload)
// ---------------------------------------------------------
app.post('/api/plant/identify', upload.single('image'), async (req, res) => {
  try {
    const provider = String(req.body?.provider || 'plantnet').toLowerCase();
    const organ = String(req.body?.organ || 'auto').toLowerCase();
    const project = String(req.body?.project || 'all').toLowerCase();
    const lat = req.body?.lat != null ? Number(req.body.lat) : null;
    const lng = req.body?.lng != null ? Number(req.body.lng) : null;

    if (!req.file?.buffer) {
      return res.status(400).json({ error: 'Missing image file (multipart field "image").' });
    }

    if (provider === 'plantnet') {
      const key = process.env.PLANTNET_API_KEY;
      if (!key) {
        return res.status(400).json({
          error: 'PLANTNET_API_KEY is not set on the server.',
          hint: 'Create a .env file in the project root (or server folder) and restart the server.',
          env: { loadedFrom: ENV.loadedFrom }
        });
      }

      const url = plantnetUrl({ project, key });
      const form = new FormData();
      form.append('images', req.file.buffer, { filename: req.file.originalname || 'image.jpg' });
      if (organ && organ !== 'auto') form.append('organs', organ);

      const r = await axios.post(url, form, {
        headers: form.getHeaders(),
        timeout: 45_000,
        maxBodyLength: Infinity
      });

      const data = r.data || {};
      const norm = normalizePlantNetResults(data);
      return res.json({
        provider: 'plantnet',
        query: { organ, project, lat, lng, filename: req.file.originalname || null },
        ...norm
      });
    }

    if (provider === 'plantid') {
      const key = process.env.PLANTID_API_KEY;
      if (!key) {
        return res.status(400).json({
          error: 'PLANTID_API_KEY is not set on the server.',
          hint: 'Add PLANTID_API_KEY to .env and restart the server.',
          env: { loadedFrom: ENV.loadedFrom }
        });
      }

      const base64 = Buffer.from(req.file.buffer).toString('base64');
      const r = await axios.post(
        'https://api.plant.id/v3/identification',
        { images: [base64] },
        {
          params: { details: 'common_names,url,wiki_description,taxonomy', language: 'en' },
          headers: { 'Api-Key': key },
          timeout: 45_000
        }
      );

      const data = r.data || {};
      const norm = normalizePlantIdResults(data);
      return res.json({
        provider: 'plantid',
        query: { organ, project: null, lat, lng, filename: req.file.originalname || null },
        ...norm
      });
    }

    return res.status(400).json({ error: `Unknown provider: ${provider}` });
  } catch (e) {
    console.error('[plant-identify] error', e?.response?.data || e);
    return res.status(500).json({ error: safeErr(e) });
  }
});

// ---------------------------------------------------------
// Plant identification by URL (used by iNaturalist Flower Photos)
// ---------------------------------------------------------
app.post('/api/plant/identify_url', async (req, res) => {
  try {
    const provider = String(req.body?.provider || 'plantnet').toLowerCase();
    const organ = String(req.body?.organ || 'auto').toLowerCase();
    const project = String(req.body?.project || 'all').toLowerCase();
    const lat = req.body?.lat != null ? Number(req.body.lat) : null;
    const lng = req.body?.lng != null ? Number(req.body.lng) : null;

    const imageUrl = req.body?.url;
    if (!imageUrl || typeof imageUrl !== 'string') {
      return res.status(400).json({ error: 'Missing "url" in JSON body.' });
    }

    // Basic SSRF protection: allow only known iNaturalist image hosts by default.
    const u = new URL(imageUrl);
    const allowedHosts = new Set([
      'inaturalist-open-data.s3.amazonaws.com',
      'static.inaturalist.org',
      'inaturalist-open-data.s3.us-east-1.amazonaws.com',
      'inaturalist-open-data.s3.amazonaws.com.cn'
    ]);
    if (!allowedHosts.has(u.hostname)) {
      return res.status(400).json({ error: `URL host not allowed: ${u.hostname}` });
    }

    const imgResp = await axios.get(imageUrl, {
      responseType: 'arraybuffer',
      timeout: 45_000,
      maxContentLength: 12 * 1024 * 1024,
      headers: { 'User-Agent': 'FloraCast3D/1.0 (plant identification proxy)' }
    });

    const buf = Buffer.from(imgResp.data);
    const filename = path.basename(u.pathname) || 'image.jpg';

    if (provider === 'plantnet') {
      const key = process.env.PLANTNET_API_KEY;
      if (!key) {
        return res.status(400).json({
          error: 'PLANTNET_API_KEY is not set on the server.',
          hint: 'Create a .env file in the project root (or server folder) and restart the server.',
          env: { loadedFrom: ENV.loadedFrom }
        });
      }

      const url = plantnetUrl({ project, key });
      const form = new FormData();
      form.append('images', buf, { filename });
      if (organ && organ !== 'auto') form.append('organs', organ);

      const r = await axios.post(url, form, {
        headers: form.getHeaders(),
        timeout: 45_000,
        maxBodyLength: Infinity
      });

      const data = r.data || {};
      const norm = normalizePlantNetResults(data);
      return res.json({
        provider: 'plantnet',
        query: { organ, project, lat, lng, url: imageUrl, filename },
        ...norm
      });
    }

    if (provider === 'plantid') {
      const key = process.env.PLANTID_API_KEY;
      if (!key) {
        return res.status(400).json({
          error: 'PLANTID_API_KEY is not set on the server.',
          hint: 'Add PLANTID_API_KEY to .env and restart the server.',
          env: { loadedFrom: ENV.loadedFrom }
        });
      }

      const base64 = buf.toString('base64');
      const r = await axios.post(
        'https://api.plant.id/v3/identification',
        { images: [base64] },
        {
          params: { details: 'common_names,url,wiki_description,taxonomy', language: 'en' },
          headers: { 'Api-Key': key },
          timeout: 45_000
        }
      );

      const data = r.data || {};
      const norm = normalizePlantIdResults(data);
      return res.json({
        provider: 'plantid',
        query: { organ, project: null, lat, lng, url: imageUrl, filename },
        ...norm
      });
    }

    return res.status(400).json({ error: `Unknown provider: ${provider}` });
  } catch (e) {
    console.error('[plant-identify-url] error', e?.response?.data || e);
    return res.status(500).json({ error: safeErr(e) });
  }
});

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

const port = process.env.PORT ? Number(process.env.PORT) : 5173;
app.listen(port, () => {
  console.log(`[FloraCast3D] server running on http://localhost:${port}`);
  if (ENV.loadedFrom) console.log(`[FloraCast3D] env loaded from: ${ENV.loadedFrom}`);
  else console.log('[FloraCast3D] no .env file found (checked common locations)');
});
