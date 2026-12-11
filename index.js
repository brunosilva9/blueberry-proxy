import express from 'express';
import * as cheerio from 'cheerio';

const app = express();
const PORT = process.env.PORT || 3001;

const TARGET = 'https://cosecha.frutoslaaguada.cl/index.php';
const RUT_RE = /^\d{7,8}-[\dkK]$/;
const MAX_RUTS = 25;
const DELAY_MS = 600;          // espaciado entre peticiones al sitio
const CACHE_TTL = 10 * 60 * 1000;
const UPSTREAM_TIMEOUT = 15000;
const RETRIES = 2;             // intento + 1 reintento
const RETRY_DELAY_MS = 1500;
const NOT_FOUND = 'No se encontraron resultados con el RUT ingresado.';

const ALLOWED_ORIGINS = ['https://brunosilva9.github.io'];
// cualquier puerto local, porque Vite salta de puerto si el 5173 esta ocupado
const LOCALHOST_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const isAllowedOrigin = (origin) =>
  ALLOWED_ORIGINS.includes(origin) || LOCALHOST_RE.test(origin);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- CORS -------------------------------------------------------------------
app.use((req, res, next) => {
  const { origin } = req.headers;
  if (origin && isAllowedOrigin(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
  }
  res.set('Vary', 'Origin');
  res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// --- cache + dedupe de peticiones en vuelo ----------------------------------
const cache = new Map();     // rutdv -> { data, at }
const inFlight = new Map();  // rutdv -> Promise

// --- scraping ---------------------------------------------------------------
async function fetchOnce(rutdv) {
  const response = await fetch(TARGET, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Connection: 'close',
    },
    body: new URLSearchParams({ rutdv, search: 'Buscar' }),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT),
  });
  if (!response.ok) throw new Error(`upstream ${response.status}`);
  return response.text();
}

// el Apache del sitio corta conexiones de vez en cuando: un reintento tapa el bache
async function fetchHtml(rutdv) {
  for (let attempt = 1; attempt <= RETRIES; attempt += 1) {
    try {
      return await fetchOnce(rutdv);
    } catch (error) {
      const cause = error.cause?.code || error.cause?.message || error.message;
      if (attempt === RETRIES) throw new Error(cause);
      console.warn(`[${rutdv}] intento ${attempt} falló (${cause}), reintentando`);
      await sleep(RETRY_DELAY_MS);
    }
  }
}

// "13/02/2026" -> "2026-02-13"
function toIso(ddmmyyyy) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(ddmmyyyy);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

function parse(html, rutdv) {
  const $ = cheerio.load(html);
  const heading = $('h5').first().text().trim();
  if (!heading || heading.startsWith(NOT_FOUND)) return null;

  const rows = [];
  $('tr').each((_, el) => {
    const cells = $(el).find('td');
    if (cells.length < 5) return;                      // salta la fila "Total Kilos"
    const date = $(cells[1]).text().trim();
    const iso = toIso(date);
    const kilos = parseFloat($(cells[4]).text().trim());
    if (!iso || Number.isNaN(kilos)) return;
    rows.push({
      week: parseInt($(cells[0]).text().trim(), 10) || null,
      date,
      iso,
      boxes: parseInt($(cells[2]).text().trim(), 10) || 0,
      species: $(cells[3]).text().trim(),
      kilos,
    });
  });

  return {
    rutdv,
    name: heading.split(':')[0].trim(),
    rows,
    total: Math.round(rows.reduce((sum, r) => sum + r.kilos, 0) * 100) / 100,
  };
}

async function getWorker(rutdv) {
  const hit = cache.get(rutdv);
  if (hit && Date.now() - hit.at < CACHE_TTL) return { data: hit.data, cached: true };

  if (inFlight.has(rutdv)) return { data: await inFlight.get(rutdv), cached: true };

  const task = (async () => {
    const data = parse(await fetchHtml(rutdv), rutdv);
    cache.set(rutdv, { data, at: Date.now() });
    return data;
  })();

  inFlight.set(rutdv, task);
  try {
    return { data: await task, cached: false };
  } finally {
    inFlight.delete(rutdv);
  }
}

// --- endpoints --------------------------------------------------------------
app.get('/cosecha', async (req, res) => {
  const requested = String(req.query.ruts || '')
    .split(',')
    .map((r) => r.replace(/[.\s'"]/g, '').trim())
    .filter(Boolean);

  const ruts = [...new Set(requested.filter((r) => RUT_RE.test(r)))].slice(0, MAX_RUTS);
  const invalid = requested.filter((r) => !RUT_RE.test(r));

  if (!ruts.length) {
    return res.status(400).json({ error: 'Falta el parámetro ruts, o ninguno es válido', invalid });
  }

  const workers = [];
  const errors = invalid.map((rutdv) => ({ rutdv, error: 'formato inválido' }));
  let hitUpstream = false;

  for (const rutdv of ruts) {
    try {
      // espaciamos solo cuando de verdad salimos a buscar al sitio
      if (hitUpstream) await sleep(DELAY_MS);
      const { data, cached } = await getWorker(rutdv);
      hitUpstream = !cached;
      if (data) workers.push(data);
      else errors.push({ rutdv, error: 'sin resultados' });
    } catch (error) {
      console.error(`[${rutdv}]`, error.message);
      errors.push({ rutdv, error: 'error al consultar' });
    }
  }

  res.set('Cache-Control', 'public, max-age=60');
  res.json({ fetchedAt: new Date().toISOString(), workers, errors });
});

// compatibilidad: devuelve el HTML crudo de un solo RUT
app.get('/scrape', async (req, res) => {
  const rutdv = String(req.query.rutdv || '').trim();
  if (!RUT_RE.test(rutdv)) return res.status(400).json({ error: 'rutdv inválido' });

  try {
    res.type('html').send(await fetchHtml(rutdv));
  } catch (error) {
    console.error(`[${rutdv}]`, error.message);
    res.status(502).json({ error: 'Error al obtener datos' });
  }
});

app.get('/', (_req, res) => {
  res.type('text').send('✅ Proxy funcionando. Usa /cosecha?ruts=12345678-9,11111111-1');
});

app.listen(PORT, () => {
  console.log(`Servidor proxy escuchando en puerto ${PORT}`);
});
