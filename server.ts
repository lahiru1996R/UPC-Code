import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface GvizCell {
  v?: string | number | boolean | null;
  f?: string | null;
}

interface GvizRow {
  c?: Array<GvizCell | null>;
}

interface GvizTable {
  cols?: Array<{ id?: string; label?: string; type?: string }>;
  rows?: GvizRow[];
}

function parseGvizJsonResponse(rawText: string): GvizTable | null {
  try {
    const startIdx = rawText.indexOf('({');
    const endIdx = rawText.lastIndexOf('});');
    if (startIdx === -1 || endIdx === -1) return null;
    const jsonStr = rawText.slice(startIdx + 1, endIdx + 1);
    const parsed = JSON.parse(jsonStr);
    if (parsed.status === 'error') return null;
    return parsed.table || null;
  } catch {
    return null;
  }
}

function gvizTableToMatrix(table: GvizTable): string[][] {
  const cols = table.cols || [];
  const rows = table.rows || [];

  const headerLabels = cols.map((c) => (c.label || '').trim());
  const hasLabels = headerLabels.some((l) => l.length > 0);

  const dataRows: string[][] = rows.map((r) => {
    const cells = r.c || [];
    return cols.map((_, idx) => {
      const cell = cells[idx];
      if (!cell) return '';
      if (cell.f !== undefined && cell.f !== null) return String(cell.f).trim();
      if (cell.v !== undefined && cell.v !== null) return String(cell.v).trim();
      return '';
    });
  });

  if (hasLabels) {
    return [headerLabels, ...dataRows];
  }
  return dataRows;
}

async function fetchSheetTabViaGviz(
  spreadsheetId: string,
  sheetName?: string
): Promise<string[][] | null> {
  try {
    const sheetParam = sheetName
      ? `&sheet=${encodeURIComponent(sheetName)}`
      : '';
    const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:json${sheetParam}`;
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; UPCFlowSync/1.0)',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
      redirect: 'follow',
    });

    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      // Redirected to Google login page (sheet is private)
      return null;
    }

    const text = await res.text();
    if (!text.includes('google.visualization.Query.setResponse')) {
      return null;
    }

    const table = parseGvizJsonResponse(text);
    if (!table) return null;
    return gvizTableToMatrix(table);
  } catch {
    return null;
  }
}

async function fetchPublicSpreadsheetTitle(spreadsheetId: string): Promise<{
  accessible: boolean;
  title: string;
}> {
  try {
    const res = await fetch(
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      {
        cache: 'no-store',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; UPCFlowSync/1.0)',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
        redirect: 'follow',
      }
    );

    const html = await res.text();
    if (
      res.url.includes('accounts.google.com') ||
      html.includes('ServiceLogin')
    ) {
      return { accessible: false, title: '' };
    }

    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    if (titleMatch && titleMatch[1]) {
      const cleaned = titleMatch[1]
        .replace(/\s*-\s*Google Sheets\s*$/i, '')
        .trim();
      if (cleaned && !cleaned.toLowerCase().includes('sign in')) {
        return { accessible: true, title: cleaned };
      }
    }
    return { accessible: res.ok, title: `Sheet_${spreadsheetId.slice(0, 8)}` };
  } catch {
    return { accessible: false, title: '' };
  }
}

async function fetchFirstMatchingTab(
  spreadsheetId: string,
  candidateNames: string[]
): Promise<string[][] | null> {
  for (const name of candidateNames) {
    const data = await fetchSheetTabViaGviz(spreadsheetId, name);
    if (data && data.length > 0) return data;
  }
  return null;
}

async function pullPublicSpreadsheetPayload(spreadsheetId: string) {
  const meta = await fetchPublicSpreadsheetTitle(spreadsheetId);
  const defaultTab = await fetchSheetTabViaGviz(spreadsheetId);

  if (!meta.accessible && !defaultTab) {
    return {
      accessible: false as const,
      requiresOAuth: true,
      message:
        'This Google Sheet is private. Either click "Sign in with Google" to authorize OAuth access, or set the Google Sheet sharing to "Anyone with the link can view/edit".',
    };
  }

  const [upcPoolRows, rawAmazonRows, rawWalmartRows, usersRows, auditRows] =
    await Promise.all([
      fetchFirstMatchingTab(spreadsheetId, [
        'UPC',
        'UPC_Pool',
        'UPC Pool (Locked)',
        'UPC Pool',
        'UPCPool',
        'Pool',
        'Barcodes',
        'Inventory',
        'Master UPC',
      ]),
      fetchFirstMatchingTab(spreadsheetId, [
        'Amazon',
        'Amazon Master Tab',
        'Amazon Listings',
        'Amazon Catalog',
        'AMZ',
      ]),
      fetchFirstMatchingTab(spreadsheetId, [
        'Walmart',
        'Walmart Catalog Tab',
        'Walmart Listings',
        'Walmart Catalog',
        'WMT',
      ]),
      fetchFirstMatchingTab(spreadsheetId, [
        'Users_Permissions',
        'Users',
        'Permissions',
        'Catalog Team',
        'People & Roles',
      ]),
      fetchFirstMatchingTab(spreadsheetId, [
        'Audit_Log',
        'Audit Trail',
        'Audit Log',
        'Audit',
        'History Log',
      ]),
    ]);

  // If GViz defaulted to returning the first (UPC) sheet for an empty Amazon or Walmart tab, filter it out
  let amazonRows = rawAmazonRows;
  let walmartRows = rawWalmartRows;
  const refPool = upcPoolRows || defaultTab;

  if (
    amazonRows &&
    refPool &&
    JSON.stringify(amazonRows) === JSON.stringify(refPool)
  ) {
    amazonRows = null;
  }
  if (
    walmartRows &&
    refPool &&
    JSON.stringify(walmartRows) === JSON.stringify(refPool)
  ) {
    walmartRows = null;
  }

  return {
    accessible: true as const,
    source: 'public_gviz' as const,
    syncedAt: new Date().toISOString(),
    spreadsheetId,
    title: meta.title || `Catalog_${spreadsheetId.slice(0, 8)}`,
    tabs: {
      UPC_Pool: upcPoolRows || defaultTab,
      Amazon: amazonRows,
      Walmart: walmartRows,
      Users_Permissions: usersRows,
      Audit_Log: auditRows,
    },
  };
}

// Server-side in-memory cache for 10,000+ row Google Sheet payloads (zero Firestore quota usage)
const serverSheetPayloadCache = new Map<string, { updatedAt: number; payload: Record<string, unknown> }>();
let latestConnectedSheetMeta: Record<string, unknown> | null = null;

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '50mb' }));

  // API Route: Get or update server-cached sheet metadata & catalog snapshot (100% free, zero Firestore quota)
  app.get('/api/sheets/cache-sync', (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const spreadsheetId = String(req.query.spreadsheetId || '').trim();
    const cached = spreadsheetId ? serverSheetPayloadCache.get(spreadsheetId) : null;
    res.json({
      sheetMeta: latestConnectedSheetMeta,
      cachedPayload: cached ? cached.payload : null,
      updatedAt: cached ? cached.updatedAt : null,
    });
  });

  app.post('/api/sheets/cache-sync', (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const { sheetMeta, spreadsheetId, payload } = req.body || {};
    if (sheetMeta && typeof sheetMeta === 'object') {
      latestConnectedSheetMeta = sheetMeta;
    }
    if (spreadsheetId && payload && typeof payload === 'object') {
      serverSheetPayloadCache.set(String(spreadsheetId).trim(), {
        updatedAt: Date.now(),
        payload,
      });
    }
    res.json({ ok: true });
  });

  // API Route: Sync / Read Google Sheet via public link
  app.get('/api/sheets/public-sync', async (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const spreadsheetId = String(req.query.spreadsheetId || '').trim();
    if (!spreadsheetId) {
      res.status(400).json({ error: 'Missing spreadsheetId parameter' });
      return;
    }

    try {
      const payload = await pullPublicSpreadsheetPayload(spreadsheetId);
      if (!payload.accessible) {
        const cached = serverSheetPayloadCache.get(spreadsheetId);
        if (cached) {
          res.json(cached.payload);
          return;
        }
        res.status(403).json(payload);
        return;
      }
      serverSheetPayloadCache.set(spreadsheetId, {
        updatedAt: Date.now(),
        payload,
      });
      res.json(payload);
    } catch (err) {
      const cached = serverSheetPayloadCache.get(spreadsheetId);
      if (cached) {
        res.json(cached.payload);
        return;
      }
      res.status(500).json({
        accessible: false,
        error: err instanceof Error ? err.message : 'Failed to inspect Google Sheet',
      });
    }
  });

  // API Route: Live Backend Google Sheet Sync (OAuth Bearer v4 API + public GViz fallback, supports 10,000+ rows via A:Z)
  app.post('/api/sheets/live-sync', async (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const spreadsheetId = String(req.body?.spreadsheetId || '').trim();
    if (!spreadsheetId) {
      res.status(400).json({ accessible: false, error: 'Missing spreadsheetId parameter' });
      return;
    }

    const authHeader = String(req.headers.authorization || '');
    const bearerToken = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';

    if (bearerToken) {
      try {
        const sheetsBase = 'https://sheets.googleapis.com/v4/spreadsheets';
        const metaRes = await fetch(`${sheetsBase}/${spreadsheetId}`, {
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            'Cache-Control': 'no-cache',
          },
        });

        if (metaRes.status === 401) {
          res.status(401).json({
            accessible: false,
            tokenExpired: true,
            error: 'Google OAuth access token expired.',
          });
          return;
        }

        if (metaRes.ok) {
          const metaData = (await metaRes.json()) as {
            properties?: { title?: string };
            spreadsheetUrl?: string;
            sheets?: Array<{ properties?: { title?: string } }>;
          };
          const title =
            metaData.properties?.title || `Catalog_${spreadsheetId.slice(0, 8)}`;
          const sheetTitles: string[] =
            metaData.sheets?.map((s) => s.properties?.title || '').filter(Boolean) || [];

          // Read full A:Z columns (no 2,000 row limit — supports 10,000+ rows in a single batchGet call)
          const rangesQuery = sheetTitles
            .map((t) => `ranges=${encodeURIComponent(`${t}!A:Z`)}`)
            .join('&');

          let valueRanges: Array<{ range?: string; values?: string[][] }> = [];
          if (rangesQuery) {
            const batchRes = await fetch(
              `${sheetsBase}/${spreadsheetId}/values:batchGet?${rangesQuery}`,
              {
                cache: 'no-store',
                headers: {
                  Authorization: `Bearer ${bearerToken}`,
                  'Cache-Control': 'no-cache',
                },
              }
            );
            if (batchRes.ok) {
              const batchData = (await batchRes.json()) as {
                valueRanges?: Array<{ range?: string; values?: string[][] }>;
              };
              valueRanges = batchData.valueRanges || [];
            }
          }

          const responsePayload = {
            accessible: true,
            source: 'oauth_api',
            syncedAt: new Date().toISOString(),
            spreadsheetId,
            title,
            spreadsheetUrl:
              metaData.spreadsheetUrl ||
              `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
            sheetTitles,
            valueRanges,
          };

          serverSheetPayloadCache.set(spreadsheetId, {
            updatedAt: Date.now(),
            payload: responsePayload,
          });

          res.json(responsePayload);
          return;
        }
      } catch (err) {
        console.warn('Backend OAuth Sheets sync fallback to GViz:', err);
      }
    }

    // Fallback to fresh uncached GViz public sync (or server memory cache if private sheet was already synced by Admin)
    try {
      const payload = await pullPublicSpreadsheetPayload(spreadsheetId);
      if (!payload.accessible) {
        const cached = serverSheetPayloadCache.get(spreadsheetId);
        if (cached) {
          res.json(cached.payload);
          return;
        }
        res.status(403).json(payload);
        return;
      }
      serverSheetPayloadCache.set(spreadsheetId, {
        updatedAt: Date.now(),
        payload,
      });
      res.json(payload);
    } catch (err) {
      const cached = serverSheetPayloadCache.get(spreadsheetId);
      if (cached) {
        res.json(cached.payload);
        return;
      }
      res.status(500).json({
        accessible: false,
        error: err instanceof Error ? err.message : 'Failed to live sync Google Sheet',
      });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: isHmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`UPC FLOW Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
