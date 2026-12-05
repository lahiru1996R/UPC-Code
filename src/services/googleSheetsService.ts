import { clearAccessToken, getAccessToken } from '../firebase';
import {
  UpcPoolItem,
  MarketplaceListing,
  UserPermission,
  AuditLogEntry,
  PlatformType,
  MarketplaceCode,
  UserRole,
  UserAccessStatus,
} from '../types';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export const CORE_SHEET_TABS = [
  'UPC_Pool',
  'Amazon',
  'Walmart',
  'Users_Permissions',
  'Audit_Log',
] as const;

export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    return match[1];
  }
  return trimmed.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function formatSheetIdSnippet(spreadsheetId: string): string {
  if (!spreadsheetId) return 'Not connected';
  if (spreadsheetId.length <= 14) return spreadsheetId;
  return `${spreadsheetId.slice(0, 6)}...${spreadsheetId.slice(-4)}`;
}

export interface LiveSheetPullResult {
  accessible: boolean;
  requiresOAuth?: boolean;
  errorMessage?: string;
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  detectedTabs: string[];
  poolItems: UpcPoolItem[];
  listings: MarketplaceListing[];
  permissions: UserPermission[];
  auditLogs: AuditLogEntry[];
}

function isBarcodeString(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  let str = String(val).trim();
  if (!str) return false;

  // Handle float format e.g. 19283746502.0 or 1.9283746502E+11
  if (/^[0-9]+\.0+$/.test(str)) {
    str = str.split('.')[0];
  }
  if (/^[0-9]+(\.[0-9]+)?[eE]\+[0-9]+$/.test(str)) {
    try {
      const num = Number(str);
      if (!isNaN(num) && num > 0) {
        str = BigInt(Math.round(num)).toString();
      }
    } catch {
      // ignore
    }
  }

  // Remove leading single quotes, double quotes, equals signs from Excel formula e.g. '019283746502 or ="019283746502"
  str = str.replace(/^['"=]+/, '').replace(/['"]+$/, '').trim();

  // If contains alphabetical letters, it's not a barcode (could be an ASIN or product title)
  if (/[a-zA-Z]/.test(str)) return false;

  const digits = str.replace(/[^0-9]/g, '');
  return digits.length >= 8 && digits.length <= 14;
}

function normalizeBarcode(val: unknown): string {
  if (val === null || val === undefined) return '';
  let str = String(val).trim();
  if (/^[0-9]+\.0+$/.test(str)) {
    str = str.split('.')[0];
  }
  if (/^[0-9]+(\.[0-9]+)?[eE]\+[0-9]+$/.test(str)) {
    try {
      const num = Number(str);
      if (!isNaN(num) && num > 0) {
        str = BigInt(Math.round(num)).toString();
      }
    } catch {
      // ignore
    }
  }
  str = str.replace(/^['"=]+/, '').replace(/['"]+$/, '').trim();
  const digits = str.replace(/[^0-9]/g, '');
  if (digits.length > 0 && digits.length < 12) {
    return digits.padStart(12, '0');
  }
  return digits.slice(0, 14);
}

export function barcodesMatch(a: unknown, b: unknown): boolean {
  const normA = normalizeBarcode(a);
  const normB = normalizeBarcode(b);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  const stripA = normA.replace(/^0+/, '');
  const stripB = normB.replace(/^0+/, '');
  return stripA.length >= 8 && stripA === stripB;
}

export function buildBarcodeLookupSet(codes: Iterable<unknown>): Set<string> {
  const set = new Set<string>();
  for (const code of codes) {
    const norm = normalizeBarcode(code);
    if (!norm) continue;
    set.add(norm);
    const stripped = norm.replace(/^0+/, '');
    if (stripped.length >= 8) {
      set.add(stripped);
    }
  }
  return set;
}

export function isBarcodeInLookupSet(
  code: unknown,
  lookupSet: Set<string>
): boolean {
  if (lookupSet.size === 0) return false;
  const norm = normalizeBarcode(code);
  if (!norm) return false;
  if (lookupSet.has(norm)) return true;
  const stripped = norm.replace(/^0+/, '');
  return stripped.length >= 8 && lookupSet.has(stripped);
}

function isNonPoolSystemTab(title: string): boolean {
  const clean = title.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    clean.includes('amazon') ||
    clean.includes('amz') ||
    clean.includes('walmart') ||
    clean.includes('wmt') ||
    clean.includes('user') ||
    clean.includes('permission') ||
    clean.includes('people') ||
    clean.includes('audit') ||
    clean.includes('log') ||
    clean.includes('history')
  );
}

function findTabEntry(
  tabMap: Map<string, string[][]>,
  keywords: string[],
  excludeSystemTabs: boolean = false
): { title: string; rows: string[][] } | null {
  // First pass: exact match
  for (const [title, rows] of tabMap.entries()) {
    if (excludeSystemTabs && isNonPoolSystemTab(title)) continue;
    const cleanTitle = title.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const kw of keywords) {
      const cleanKw = kw.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cleanTitle === cleanKw) {
        return { title, rows };
      }
    }
  }
  // Second pass: substring match
  for (const [title, rows] of tabMap.entries()) {
    if (excludeSystemTabs && isNonPoolSystemTab(title)) continue;
    const cleanTitle = title.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const kw of keywords) {
      const cleanKw = kw.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cleanTitle.includes(cleanKw)) {
        return { title, rows };
      }
    }
  }
  return null;
}

function parsePoolRows(rows: string[][] | null | undefined): UpcPoolItem[] {
  if (!rows || rows.length === 0) return [];
  const items: UpcPoolItem[] = [];
  const seenUpcs = new Set<string>();
  const today = new Date().toISOString().split('T')[0];

  const headerRow = (rows[0] || []).map((h) => String(h || '').trim().toLowerCase());
  const firstRowHasBarcode = (rows[0] || []).some((cell) => isBarcodeString(cell));
  const startIdx = firstRowHasBarcode ? 0 : 1;

  let upcCol = headerRow.findIndex((h) =>
    h.includes('upc') || h.includes('barcode') || h.includes('gtin') || h.includes('ean') || h.includes('code')
  );
  let notesCol = headerRow.findIndex((h) =>
    h.includes('note') || h.includes('batch') || h.includes('title') || h.includes('name') || h.includes('desc')
  );
  let dateCol = headerRow.findIndex((h) => h.includes('date'));
  let statusCol = headerRow.findIndex((h) => h.includes('status') || h.includes('state'));

  if (upcCol === -1) upcCol = 0;
  if (notesCol === -1) notesCol = 1;
  if (dateCol === -1) dateCol = 2;
  if (statusCol === -1) statusCol = 3;

  for (let idx = startIdx; idx < rows.length; idx++) {
    const row = rows[idx];
    if (!row || row.every((c) => !c || !String(c).trim())) continue;

    let rawVal = row[upcCol] !== undefined ? String(row[upcCol]).trim() : '';
    if (!isBarcodeString(rawVal)) {
      const found = row.find((c) => isBarcodeString(c));
      if (found) rawVal = String(found).trim();
    }
    if (!isBarcodeString(rawVal)) continue;

    const upcCode = normalizeBarcode(rawVal);
    if (!upcCode) continue;

    if (seenUpcs.has(upcCode)) {
      continue;
    }
    seenUpcs.add(upcCode);

    const batchNotes =
      (row[notesCol] ? String(row[notesCol]).trim() : '') ||
      'Synced from Google Sheet';
    const dateAdded =
      (row[dateCol] ? String(row[dateCol]).trim() : '') || today;
    const rawStatus = (row[statusCol] ? String(row[statusCol]) : 'Available').trim().toLowerCase();
    const status: 'Available' | 'Assigned' =
      rawStatus.includes('assign') || rawStatus.includes('used') || rawStatus.includes('claim')
        ? 'Assigned'
        : 'Available';

    items.push({
      id: `upc_${upcCode}`,
      workspaceId: 'enterprise_core',
      upcCode,
      batchNotes: batchNotes.slice(0, 300),
      dateAdded: dateAdded.slice(0, 64),
      status,
      batchId: 'Live Sheet Sync',
      claimedByUid: 'sheet_sync',
      sheetRow: idx + 1,
    });
  }

  return items;
}

function parseMarketplaceRows(
  rows: string[][] | null | undefined,
  defaultPlatform: PlatformType
): MarketplaceListing[] {
  if (!rows || rows.length === 0) return [];
  const listings: MarketplaceListing[] = [];
  const today = new Date().toISOString().split('T')[0];

  const headerRow = (rows[0] || []).map((h) => String(h || '').trim().toLowerCase());
  const firstRowHasBarcode = (rows[0] || []).some((cell) => isBarcodeString(cell));
  const startIdx = firstRowHasBarcode ? 0 : 1;

  let upcCol = headerRow.findIndex((h) =>
    h.includes('upc') || h.includes('barcode') || h.includes('gtin') || h.includes('ean') || h === 'code'
  );
  let titleCol = headerRow.findIndex((h) =>
    h.includes('title') || h.includes('name') || h.includes('product') || h.includes('prodcut') || h.includes('item_name') || h.includes('desc') || h === 'listing'
  );
  let mpCol = headerRow.findIndex((h) =>
    h.includes('country') || h.includes('market') || h.includes('region') || h === 'locale'
  );
  let skuCol = headerRow.findIndex((h) =>
    h.includes('sku') || h.includes('seller_sku') || h.includes('sellersku') || h.includes('ref')
  );
  let dateCol = headerRow.findIndex((h) => h.includes('date'));
  let idCol = headerRow.findIndex((h) =>
    h.includes('asin') || h.includes('item_id') || h.includes('itemid') || h.includes('product_id') || h === 'id' || h === 'asin/id'
  );
  let userCol = headerRow.findIndex((h) =>
    h.includes('by') || h.includes('user') || h.includes('email') || h.includes('assigned_by')
  );
  let statusCol = headerRow.findIndex((h) => h.includes('status'));

  // Default fallbacks matching standard 5-column layout: UPC (0) | Product Name (1) | Country (2) | SKU (3) | Date (4)
  if (upcCol === -1) upcCol = 0;
  if (titleCol === -1) titleCol = 1;
  if (mpCol === -1) mpCol = 2;
  if (skuCol === -1) skuCol = 3;
  if (dateCol === -1) dateCol = 4;

  for (let idx = startIdx; idx < rows.length; idx++) {
    const row = rows[idx];
    if (!row || row.every((c) => !c || !String(c).trim())) continue;

    let rawVal = row[upcCol] !== undefined ? String(row[upcCol]).trim() : '';
    let foundCellCol = upcCol;
    if (!isBarcodeString(rawVal)) {
      const foundIdx = row.findIndex((c) => isBarcodeString(c));
      if (foundIdx !== -1) {
        rawVal = String(row[foundIdx]).trim();
        foundCellCol = foundIdx;
      }
    }
    if (!isBarcodeString(rawVal)) continue;

    const upcCode = normalizeBarcode(rawVal);
    if (!upcCode) continue;

    const rawTitle = titleCol !== -1 && titleCol !== foundCellCol && row[titleCol] ? String(row[titleCol]).trim() : '';
    const rawSku = skuCol !== -1 && skuCol !== foundCellCol && row[skuCol] ? String(row[skuCol]).trim() : '';
    const rawId = idCol !== -1 && idCol !== foundCellCol && row[idCol] ? String(row[idCol]).trim() : '';

    // Parsed successfully even if title is empty, relying strictly on UPC + Marketplace Country for duplicate audits

    // Determine platform
    let platform = defaultPlatform;
    const channelCol = headerRow.findIndex((h) => h.includes('platform') || h.includes('channel') || h.includes('store'));
    if (channelCol !== -1 && row[channelCol]) {
      const ch = String(row[channelCol]).toLowerCase();
      if (ch.includes('walmart')) platform = 'Walmart';
      else if (ch.includes('amazon')) platform = 'Amazon';
    }

    const listingName = (rawTitle || `Catalog Item ${upcCode}`).trim();
    let rawMp = (row[mpCol] ? String(row[mpCol]) : 'US').trim().toUpperCase();
    if (rawMp === 'CANADA' || rawMp === 'CAN') rawMp = 'CA';
    if (rawMp === 'USA' || rawMp === 'UNITED STATES' || rawMp === 'US.COM') rawMp = 'US';
    if (rawMp === 'UK' || rawMp === 'UNITED KINGDOM' || rawMp === 'GB') rawMp = 'UK';
    if (rawMp === 'MEXICO' || rawMp === 'MX') rawMp = 'MX';

    const validMps: MarketplaceCode[] = ['US', 'CA', 'UK', 'DE', 'JP', 'AU', 'MX'];
    const marketplace: MarketplaceCode = validMps.includes(rawMp as MarketplaceCode)
      ? (rawMp as MarketplaceCode)
      : 'US';

    const itemId = (rawId || '-').trim();
    // SKU is ONLY applicable for Walmart UPC codes (manual entry); Amazon has no SKU!
    const sku = platform === 'Walmart' ? (rawSku || '-').trim() : '-';
    const assignedByEmail = (userCol !== -1 && row[userCol] ? String(row[userCol]) : 'Google Sheet').trim();
    const dateAssigned = (dateCol !== -1 && row[dateCol] ? String(row[dateCol]) : today).trim();
    const rawStatus = (statusCol !== -1 && row[statusCol] ? String(row[statusCol]) : 'Active').trim().toLowerCase();
    const status: 'Active' | 'Blocked' | 'Flagged' = rawStatus.includes('block')
      ? 'Blocked'
      : rawStatus.includes('flag') || rawStatus.includes('conflict')
      ? 'Flagged'
      : 'Active';

    listings.push({
      id: `lst_${platform.toLowerCase()}_${upcCode}_${marketplace.toLowerCase()}_row${idx + 1}`,
      workspaceId: 'enterprise_core',
      upcCode,
      listingName,
      platform,
      marketplace,
      itemId,
      sku,
      assignedByUid: 'sheet_sync',
      assignedByEmail,
      dateAssigned,
      status,
      sheetRow: idx + 1,
    });
  }

  return listings;
}

function parseUsersPermissionsRows(
  rows: string[][] | null | undefined
): UserPermission[] {
  if (!rows || rows.length === 0) return [];
  const users: UserPermission[] = [];
  const today = new Date().toISOString().split('T')[0];

  // Dynamically detect header columns so sheets with [Google_Email, Role, Status]
  // OR [Google_Email, Full_Name, Role, Status, Added_By, Date_Added] both parse accurately.
  const firstRow = rows[0] || [];
  const normalizedHeaders = firstRow.map((h) =>
    (h || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  );
  const looksLikeHeader = normalizedHeaders.some(
    (h) =>
      h.includes('email') ||
      h === 'role' ||
      h === 'status' ||
      h.includes('fullname') ||
      h.includes('permission')
  );

  let emailIdx = 0;
  let nameIdx = -1;
  let roleIdx = 2;
  let statusIdx = 3;
  let addedByIdx = 4;
  let dateIdx = 5;

  if (looksLikeHeader) {
    const foundEmail = normalizedHeaders.findIndex(
      (h) => h.includes('email') || h.includes('gmail') || h === 'user'
    );
    const foundName = normalizedHeaders.findIndex(
      (h) => h.includes('name') && !h.includes('user')
    );
    const foundRole = normalizedHeaders.findIndex(
      (h) => h.includes('role') || h.includes('permission') || h.includes('access')
    );
    const foundStatus = normalizedHeaders.findIndex(
      (h) => h.includes('status') || h.includes('state') || h === 'active'
    );
    const foundAddedBy = normalizedHeaders.findIndex(
      (h) => h.includes('addedby') || h.includes('invitedby')
    );
    const foundDate = normalizedHeaders.findIndex(
      (h) => h.includes('date') || h.includes('created')
    );

    emailIdx = foundEmail >= 0 ? foundEmail : 0;
    nameIdx = foundName;
    roleIdx = foundRole >= 0 ? foundRole : nameIdx >= 0 ? 2 : 1;
    statusIdx = foundStatus >= 0 ? foundStatus : roleIdx + 1;
    addedByIdx = foundAddedBy >= 0 ? foundAddedBy : -1;
    dateIdx = foundDate >= 0 ? foundDate : -1;
  } else {
    // Headerless fallback: infer 3-column [email, role, status] vs 6-column [email, name, role, status, ...]
    const sample = rows[0] || [];
    const col1Lower = (sample[1] || '').trim().toLowerCase();
    if (col1Lower.includes('admin') || col1Lower.includes('member') || col1Lower.includes('editor')) {
      emailIdx = 0;
      nameIdx = -1;
      roleIdx = 1;
      statusIdx = 2;
      addedByIdx = 3;
      dateIdx = 4;
    } else {
      nameIdx = 1;
    }
  }

  const startRow = looksLikeHeader ? 1 : 0;
  for (let idx = startRow; idx < rows.length; idx++) {
    const row = rows[idx] || [];
    const email = (row[emailIdx] || '').trim().toLowerCase();
    if (!email || !email.includes('@')) continue;

    const fullName =
      nameIdx >= 0 && row[nameIdx]?.trim()
        ? row[nameIdx].trim()
        : email.split('@')[0];

    const rawRole = (row[roleIdx] || 'Catalog Member').trim().toLowerCase();
    const role: UserRole = rawRole.includes('admin') ? 'Admin' : 'Catalog Member';

    const rawStatus = (statusIdx >= 0 ? row[statusIdx] || '' : '').trim().toLowerCase();
    // Require Status = Active when a Status value is provided; reject Revoked/Inactive/Disabled/etc.
    const isActiveStatus =
      rawStatus === ''
        ? true
        : rawStatus === 'active' ||
          rawStatus === 'enabled' ||
          rawStatus === 'approved' ||
          rawStatus === 'yes' ||
          rawStatus === 'true';
    const status: UserAccessStatus = isActiveStatus ? 'Active' : 'Revoked';

    const addedBy = addedByIdx >= 0 && row[addedByIdx]?.trim() ? row[addedByIdx].trim() : email;
    const dateAdded = dateIdx >= 0 && row[dateIdx]?.trim() ? row[dateIdx].trim() : today;

    users.push({
      id: email.replace(/[^a-z0-9_-]/g, '_'),
      workspaceId: 'enterprise_core',
      googleEmail: email,
      fullName,
      avatarUrl: '',
      role,
      status,
      addedBy,
      addedByUid: 'sheet_sync',
      dateAdded,
    });
  }

  return users;
}

/**
 * Fast, strictly read-only fetch of ONLY the Users_Permissions tab from the connected Google Sheet.
 * Uses the signed-in user's Google OAuth Bearer token first, with public/server fallback.
 */
export async function fetchUsersPermissionsFromGoogleSheet(
  spreadsheetId: string
): Promise<{ accessible: boolean; permissions: UserPermission[]; errorMessage?: string }> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  if (!cleanId) {
    return { accessible: false, permissions: [], errorMessage: 'No Google Sheet ID connected.' };
  }

  const token = await getAccessToken();
  if (token) {
    try {
      const metaRes = await fetch(
        `${SHEETS_API_BASE}/${cleanId}?fields=sheets.properties.title`,
        {
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (metaRes.status === 401) {
        clearAccessToken();
      } else if (metaRes.ok) {
        const metaData = await metaRes.json();
        const sheetTitles: string[] = (metaData.sheets || []).map(
          (s: { properties?: { title?: string } }) => s.properties?.title || ''
        );

        const permTabTitle =
          sheetTitles.find((t) => {
            const norm = t.toLowerCase().replace(/[^a-z0-9]/g, '');
            return (
              norm === 'userspermissions' ||
              norm === 'userpermissions' ||
              norm.includes('permission') ||
              norm === 'users' ||
              norm === 'team' ||
              norm === 'catalogteam'
            );
          }) || 'Users_Permissions';

        const range = `'${permTabTitle.replace(/'/g, "''")}'!A:H`;
        const valRes = await fetch(
          `${SHEETS_API_BASE}/${cleanId}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
          {
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}` },
          }
        );

        if (valRes.ok) {
          const valData = await valRes.json();
          const rows: string[][] = valData.values || [];
          return {
            accessible: true,
            permissions: parseUsersPermissionsRows(rows),
          };
        }
      }
    } catch {
      // Fall through to full pull fallback below
    }
  }

  // Fallback to server proxy / public sync if OAuth token wasn't available or direct lookup failed
  try {
    const fullPull = await pullFullCatalogFromGoogleSheet(cleanId);
    if (fullPull.accessible) {
      return {
        accessible: true,
        permissions: fullPull.permissions,
      };
    }
    return {
      accessible: false,
      permissions: [],
      errorMessage: fullPull.errorMessage,
    };
  } catch (err) {
    return {
      accessible: false,
      permissions: [],
      errorMessage: err instanceof Error ? err.message : 'Failed to read Users_Permissions tab',
    };
  }
}

function parseAuditRows(rows: string[][] | null | undefined): AuditLogEntry[] {
  if (!rows || rows.length === 0) return [];
  const logs: AuditLogEntry[] = [];

  rows.forEach((row, idx) => {
    const ts = (row[0] || '').trim();
    if (!ts) return;
    if (idx === 0 && ts.toLowerCase().includes('timestamp')) return;

    const actionType = (row[1] || 'Sheet Event').trim();
    const userEmail = (row[2] || 'sheet@user').trim();
    const upcCode = (row[3] || 'N/A').trim();
    const details = (row[4] || 'Synced from Google Sheet').trim();
    const rawRes = (row[5] || 'SUCCESS').trim().toUpperCase();
    const result: 'SUCCESS' | 'BLOCKED' | 'VERIFIED' =
      rawRes === 'BLOCKED'
        ? 'BLOCKED'
        : rawRes === 'VERIFIED'
        ? 'VERIFIED'
        : 'SUCCESS';

    logs.push({
      id: `audit_sheet_${idx + 1}`,
      workspaceId: 'enterprise_core',
      timestamp: ts,
      actionType,
      userUid: 'sheet_sync',
      userEmail,
      upcCode,
      details,
      result,
    });
  });

  return logs;
}

/**
 * Fallback parser when a user connects a custom Google Sheet that does not yet have
 * separate 'UPC_Pool', 'Amazon', and 'Walmart' tabs (e.g., all rows are in 'Sheet1').
 */
function parseUniversalSheetTab(rows: string[][] | null | undefined): {
  poolItems: UpcPoolItem[];
  listings: MarketplaceListing[];
} {
  if (!rows || rows.length === 0) return { poolItems: [], listings: [] };
  const poolItems: UpcPoolItem[] = [];
  const listings: MarketplaceListing[] = [];
  const today = new Date().toISOString().split('T')[0];

  const headerRow = (rows[0] || []).map((h) => h.trim().toLowerCase());
  const firstRowHasBarcode = (rows[0] || []).some((cell) => isBarcodeString(cell));
  const startRowIdx = firstRowHasBarcode ? 0 : 1;

  // Detect column indices by header names if present
  const upcColIdx = Math.max(
    0,
    headerRow.findIndex(
      (h) => h.includes('upc') || h.includes('barcode') || h.includes('gtin') || h.includes('ean')
    )
  );
  const titleColIdx = headerRow.findIndex(
    (h) => h.includes('title') || h.includes('name') || h.includes('product') || h.includes('item')
  );
  const asinColIdx = headerRow.findIndex(
    (h) => h.includes('asin') || h.includes('item_id') || h.includes('itemid')
  );
  const skuColIdx = headerRow.findIndex((h) => h.includes('sku'));
  const channelColIdx = headerRow.findIndex(
    (h) => h.includes('channel') || h.includes('platform') || h.includes('store')
  );
  const mpColIdx = headerRow.findIndex(
    (h) => h.includes('market') || h.includes('region') || h.includes('country')
  );
  const statusColIdx = headerRow.findIndex((h) => h.includes('status'));

  for (let i = startRowIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => !c.trim())) continue;

    // Find barcode in upcColIdx or scan row for a barcode string
    let rawBarcode = (row[upcColIdx] || '').trim();
    if (!isBarcodeString(rawBarcode)) {
      const foundCell = row.find((c) => isBarcodeString(c));
      if (foundCell) rawBarcode = foundCell.trim();
    }
    if (!rawBarcode) continue;

    const upcCode = isBarcodeString(rawBarcode)
      ? normalizeBarcode(rawBarcode)
      : rawBarcode;

    const titleVal =
      titleColIdx >= 0 ? (row[titleColIdx] || '').trim() : (row[1] || '').trim();
    const asinVal =
      asinColIdx >= 0 ? (row[asinColIdx] || '').trim() : (row[3] || '').trim();
    const skuVal =
      skuColIdx >= 0 ? (row[skuColIdx] || '').trim() : (row[4] || '').trim();
    const channelVal =
      channelColIdx >= 0 ? (row[channelColIdx] || '').trim().toLowerCase() : '';
    const statusVal =
      statusColIdx >= 0 ? (row[statusColIdx] || '').trim().toLowerCase() : '';

    const looksAssigned =
      Boolean(asinVal) ||
      Boolean(skuVal) ||
      statusVal.includes('assign') ||
      statusVal.includes('active');

    poolItems.push({
      id: `upc_${upcCode}_${i}`,
      workspaceId: 'enterprise_core',
      upcCode,
      batchNotes: titleVal || 'Synced from Google Sheet',
      dateAdded: today,
      status: looksAssigned ? 'Assigned' : 'Available',
      batchId: 'Sheet Import',
      claimedByUid: 'sheet_sync',
      sheetRow: i + 1,
    });

    if (looksAssigned) {
      const platform: PlatformType =
        channelVal.includes('walmart') ||
        skuVal.toUpperCase().startsWith('WMT') ||
        asinVal.toUpperCase().startsWith('WMT')
          ? 'Walmart'
          : 'Amazon';
      const rawMp = mpColIdx >= 0 ? (row[mpColIdx] || 'US').trim().toUpperCase() : 'US';
      const validMps: MarketplaceCode[] = ['US', 'CA', 'UK', 'DE', 'JP', 'AU', 'MX'];
      const marketplace: MarketplaceCode = validMps.includes(rawMp as MarketplaceCode)
        ? (rawMp as MarketplaceCode)
        : 'US';

      listings.push({
        id: `lst_${platform.toLowerCase()}_${upcCode}_row${i + 1}`,
        workspaceId: 'enterprise_core',
        upcCode,
        listingName: titleVal || `Catalog Item ${upcCode}`,
        platform,
        marketplace,
        itemId: asinVal || (platform === 'Amazon' ? `ASIN-${i}` : `WMT-${i}`),
        sku: skuVal || `${platform === 'Amazon' ? 'AMZ' : 'WMT'}-${upcCode.slice(-6)}-${marketplace}`,
        assignedByUid: 'sheet_sync',
        assignedByEmail: 'sheet-sync@catalog',
        dateAssigned: today,
        status: 'Active',
        sheetRow: i + 1,
      });
    }
  }

  return { poolItems, listings };
}

/**
 * Pulls live data from a Google Sheet by ID:
 * 1. Uses Google Sheets REST API v4 with OAuth Bearer token if signed in.
 * 2. Falls back to /api/sheets/public-sync server proxy for link-shared sheets when not signed in.
 */
export async function pullFullCatalogFromGoogleSheet(
  spreadsheetId: string
): Promise<LiveSheetPullResult> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${cleanId}/edit`;

  if (!cleanId) {
    return {
      accessible: false,
      errorMessage: 'Please enter a valid Google Sheet URL or ID.',
      spreadsheetId: '',
      title: 'No Google Sheet Connected',
      spreadsheetUrl: '',
      detectedTabs: [],
      poolItems: [],
      listings: [],
      permissions: [],
      auditLogs: [],
    };
  }

  let token = await getAccessToken();

  const buildResultFromTabMap = async (
    title: string,
    sheetTitles: string[],
    resolvedSheetUrl: string,
    tabMap: Map<string, string[][]>
  ): Promise<LiveSheetPullResult> => {
    const upcPoolEntry = findTabEntry(
      tabMap,
      [
        'upc',
        'upc_pool',
        'upcpool',
        'upc pool',
        'upc pool (locked)',
        'upc pull',
        'upc_pull',
        'upcpull',
        'pool',
        'barcodes',
        'inventory',
        'master upc',
      ],
      true
    );
    const amazonEntry = findTabEntry(tabMap, [
      'amazon',
      'amz',
      'amazon master tab',
      'amazon catalog',
      'amazon master',
      'amazon listings',
    ]);
    const walmartEntry = findTabEntry(tabMap, [
      'walmart',
      'wmt',
      'walmart catalog tab',
      'walmart catalog',
      'walmart master',
      'walmart listings',
    ]);
    const permissionsEntry = findTabEntry(tabMap, [
      'users_permissions',
      'users',
      'permissions',
      'team',
      'catalog team',
      'people & roles',
    ]);
    const auditEntry = findTabEntry(tabMap, [
      'audit_log',
      'audit trail',
      'audit log',
      'audit',
      'logs',
      'history log',
    ]);

    let poolItems = parsePoolRows(upcPoolEntry?.rows || tabMap.get('UPC') || tabMap.get('UPC_Pool'));
    const amazonListings = parseMarketplaceRows(amazonEntry?.rows || tabMap.get('Amazon'), 'Amazon');
    const walmartListings = parseMarketplaceRows(walmartEntry?.rows || tabMap.get('Walmart'), 'Walmart');
    let listings = [...amazonListings, ...walmartListings];
    const permissions = parseUsersPermissionsRows(
      permissionsEntry?.rows || tabMap.get('Users_Permissions')
    );
    const auditLogs = parseAuditRows(auditEntry?.rows || tabMap.get('Audit_Log'));

    if (poolItems.length === 0 && listings.length === 0 && sheetTitles.length === 1) {
      const singleTabRows = tabMap.get(sheetTitles[0]);
      const parsed = parseUniversalSheetTab(singleTabRows);
      poolItems = parsed.poolItems;
      listings = parsed.listings;
    }

    // Read-only memory filter: exclude pool rows already assigned to Amazon/Walmart without mutating the sheet
    if (listings.length > 0 && poolItems.length > 0) {
      const assignedSet = buildBarcodeLookupSet(listings.map((l) => l.upcCode));
      poolItems = poolItems.filter(
        (p) => !isBarcodeInLookupSet(p.upcCode, assignedSet)
      );
    }

    return {
      accessible: true,
      spreadsheetId: cleanId,
      title,
      spreadsheetUrl: resolvedSheetUrl || spreadsheetUrl,
      detectedTabs: sheetTitles,
      poolItems,
      listings,
      permissions,
      auditLogs,
    };
  };

  // Path 1: Direct Authenticated Google Sheets REST API v4 (works on ALL static hosts & full-stack servers, reads full A:Z for 10,000+ rows)
  if (token) {
    try {
      const metaRes = await fetch(`${SHEETS_API_BASE}/${cleanId}`, {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });

      if (metaRes.status === 401) {
        clearAccessToken();
        token = null;
      } else if (metaRes.ok) {
        const metaData = await metaRes.json();
        const title: string =
          metaData.properties?.title || `Catalog_${cleanId.slice(0, 8)}`;
        const sheetTitles: string[] =
          metaData.sheets?.map(
            (s: { properties?: { title?: string } }) => s.properties?.title || ''
          ) || [];

        const rangesQuery = sheetTitles
          .filter(Boolean)
          .map((t) => `ranges=${encodeURIComponent(`${t}!A:Z`)}`)
          .join('&');

        const batchRes = await fetch(
          `${SHEETS_API_BASE}/${cleanId}/values:batchGet?${rangesQuery}`,
          {
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}` },
          }
        );

        const tabMap = new Map<string, string[][]>();
        if (batchRes.ok) {
          const batchData = await batchRes.json();
          const valueRanges: Array<{ range?: string; values?: string[][] }> =
            batchData.valueRanges || [];
          valueRanges.forEach((vr, idx) => {
            const tName = sheetTitles[idx] || vr.range?.split('!')[0] || '';
            tabMap.set(tName, vr.values || []);
          });
        }

        return await buildResultFromTabMap(
          title,
          sheetTitles,
          metaData.spreadsheetUrl || spreadsheetUrl,
          tabMap
        );
      }
    } catch (err) {
      console.warn('Direct Google Sheets v4 API notice, falling back to server proxy:', err);
    }
  }

  // Path 2: Backend Live Sync fallback (/api/sheets/live-sync) when running with Express server
  try {
    const liveSyncRes = await fetch('/api/sheets/live-sync', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ spreadsheetId: cleanId }),
    });

    if (liveSyncRes.status === 401) {
      clearAccessToken();
      token = null;
    } else if (liveSyncRes.ok) {
      const contentType = liveSyncRes.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const liveData = await liveSyncRes.json();
        if (liveData.accessible && liveData.source === 'oauth_api') {
          const sheetTitles: string[] = liveData.sheetTitles || [];
          const valueRanges: Array<{ range?: string; values?: string[][] }> =
            liveData.valueRanges || [];
          const tabMap = new Map<string, string[][]>();
          valueRanges.forEach((vr, idx) => {
            const tName = sheetTitles[idx] || vr.range?.split('!')[0] || '';
            tabMap.set(tName, vr.values || []);
          });
          return await buildResultFromTabMap(
            liveData.title || `Catalog_${cleanId.slice(0, 8)}`,
            sheetTitles,
            liveData.spreadsheetUrl || spreadsheetUrl,
            tabMap
          );
        } else if (liveData.accessible && liveData.tabs) {
          const tabs = liveData.tabs as Record<string, string[][] | null>;
          const tabMap = new Map<string, string[][]>();
          const sheetTitles: string[] = [];
          for (const [k, rows] of Object.entries(tabs)) {
            if (Array.isArray(rows)) {
              tabMap.set(k, rows);
              sheetTitles.push(k);
            }
          }
          return await buildResultFromTabMap(
            liveData.title || `Catalog_${cleanId.slice(0, 8)}`,
            sheetTitles,
            liveData.spreadsheetUrl || spreadsheetUrl,
            tabMap
          );
        }
      }
    }
  } catch {
    // Ignore on static hosts where /api/sheets/live-sync does not exist
  }

  // Path 3: Server-side public/shared Google Sheet sync endpoint (no-store)
  try {
    const proxyRes = await fetch(
      `/api/sheets/public-sync?spreadsheetId=${encodeURIComponent(cleanId)}&_t=${Date.now()}`,
      { cache: 'no-store' }
    );
    const data = await proxyRes.json();

    if (!proxyRes.ok || !data.accessible) {
      return {
        accessible: false,
        requiresOAuth: Boolean(data.requiresOAuth),
        errorMessage:
          data.message ||
          data.error ||
          'Could not read Google Sheet. Make sure the Sheet is shared ("Anyone with the link") or click "Sign in with Google" to authorize access.',
        spreadsheetId: cleanId,
        title: 'Authorization Required',
        spreadsheetUrl,
        detectedTabs: [],
        poolItems: [],
        listings: [],
        permissions: [],
        auditLogs: [],
      };
    }

    const tabs = data.tabs || {};
    const detectedTabs: string[] = [];
    if (tabs.UPC_Pool) detectedTabs.push('UPC_Pool');
    if (tabs.Amazon) detectedTabs.push('Amazon');
    if (tabs.Walmart) detectedTabs.push('Walmart');
    if (tabs.Users_Permissions) detectedTabs.push('Users_Permissions');
    if (tabs.Audit_Log) detectedTabs.push('Audit_Log');

    let poolItems = parsePoolRows(tabs.UPC_Pool);
    const amazonListings = parseMarketplaceRows(tabs.Amazon, 'Amazon');
    const walmartListings = parseMarketplaceRows(tabs.Walmart, 'Walmart');
    let listings = [...amazonListings, ...walmartListings];
    const permissions = parseUsersPermissionsRows(tabs.Users_Permissions);
    const auditLogs = parseAuditRows(tabs.Audit_Log);

    // Read-only memory filter: exclude pool rows already assigned to Amazon/Walmart without mutating the sheet
    if (listings.length > 0 && poolItems.length > 0) {
      const assignedSet = buildBarcodeLookupSet(listings.map((l) => l.upcCode));
      poolItems = poolItems.filter(
        (p) => !isBarcodeInLookupSet(p.upcCode, assignedSet)
      );
    }

    return {
      accessible: true,
      spreadsheetId: cleanId,
      title: data.title || `Sheet_${cleanId.slice(0, 8)}`,
      spreadsheetUrl,
      detectedTabs,
      poolItems,
      listings,
      permissions,
      auditLogs,
    };
  } catch (err) {
    return {
      accessible: false,
      errorMessage:
        err instanceof Error ? err.message : 'Failed to connect to Google Sheet',
      spreadsheetId: cleanId,
      title: 'Connection Error',
      spreadsheetUrl,
      detectedTabs: [],
      poolItems: [],
      listings: [],
      permissions: [],
      auditLogs: [],
    };
  }
}

export async function ensureCoreTabsAndHeaders(
  spreadsheetId: string
): Promise<boolean> {
  const token = await getAccessToken();
  if (!token || !spreadsheetId) return false;

  try {
    const metaRes = await fetch(`${SHEETS_API_BASE}/${spreadsheetId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!metaRes.ok) return false;
    const metaData = await metaRes.json();
    const existingNames: string[] =
      metaData.sheets?.map(
        (s: { properties?: { title?: string } }) => s.properties?.title || ''
      ) || [];

    const missingTabs = CORE_SHEET_TABS.filter(
      (tab) => !findMatchingExistingTab(existingNames, tab)
    );

    if (missingTabs.length > 0) {
      const requests = missingTabs.map((title) => ({
        addSheet: {
          properties: { title, gridProperties: { frozenRowCount: 1 } },
        },
      }));
      await fetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests }),
      });
    }

    const headerData = [
      {
        range: 'UPC_Pool!A1:D1',
        values: [['UPC_Code', 'Batch_Notes', 'Date_Added', 'Status']],
      },
      {
        range: 'Amazon!A1:E1',
        values: [['UPC', 'Product Name', 'Country', 'SKU', 'Date']],
      },
      {
        range: 'Walmart!A1:E1',
        values: [['UPC', 'Product Name', 'Country', 'SKU', 'Date']],
      },
      {
        range: 'Users_Permissions!A1:F1',
        values: [
          ['Google_Email', 'Full_Name', 'Role', 'Status', 'Added_By', 'Date_Added'],
        ],
      },
      {
        range: 'Audit_Log!A1:F1',
        values: [
          ['Timestamp', 'Action_Type', 'User_Email', 'UPC_Code', 'Details', 'Result'],
        ],
      },
    ];

    await fetch(`${SHEETS_API_BASE}/${spreadsheetId}/values:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: headerData,
      }),
    });

    return true;
  } catch (err) {
    console.warn('Could not initialize tabs on spreadsheet:', err);
    return false;
  }
}

export async function createMasterCatalogSpreadsheet(
  title: string,
  poolItems: UpcPoolItem[],
  listings: MarketplaceListing[],
  permissions: UserPermission[],
  auditLogs: AuditLogEntry[]
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string } | null> {
  const token = await getAccessToken();
  if (!token) return null;

  const createPayload = {
    properties: { title },
    sheets: CORE_SHEET_TABS.map((tabName) => ({
      properties: {
        title: tabName,
        gridProperties: { frozenRowCount: 1 },
      },
    })),
  };

  const res = await fetch(SHEETS_API_BASE, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(createPayload),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Sheets API error (${res.status}): ${errText}`);
  }

  const created = await res.json();
  const spreadsheetId: string = created.spreadsheetId;
  const spreadsheetUrl: string =
    created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  const amazonRows = listings
    .filter((l) => l.platform === 'Amazon')
    .map((l) => [
      l.upcCode,
      l.listingName,
      l.marketplace,
      l.itemId,
      l.sku,
      l.assignedByEmail,
      l.dateAssigned,
      l.status,
    ]);

  const walmartRows = listings
    .filter((l) => l.platform === 'Walmart')
    .map((l) => [
      l.upcCode,
      l.listingName,
      l.marketplace,
      l.itemId,
      l.sku,
      l.assignedByEmail,
      l.dateAssigned,
      l.status,
    ]);

  const poolRows = poolItems.map((p) => [
    p.upcCode,
    p.batchNotes,
    p.dateAdded,
    p.status,
  ]);

  const permissionRows = permissions.map((u) => [
    u.googleEmail,
    u.fullName,
    u.role,
    u.status,
    u.addedBy,
    u.dateAdded,
  ]);

  const auditRows = auditLogs.map((a) => [
    a.timestamp,
    a.actionType,
    a.userEmail,
    a.upcCode,
    a.details,
    a.result,
  ]);

  await fetch(`${SHEETS_API_BASE}/${spreadsheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: [
        {
          range: 'UPC_Pool!A1',
          values: [['UPC_Code', 'Batch_Notes', 'Date_Added', 'Status'], ...poolRows],
        },
        {
          range: 'Amazon!A1',
          values: [
            ['UPC', 'Product Name', 'Country', 'SKU', 'Date'],
            ...amazonRows.map((r) => [r[0], r[1], r[2], '', r[6]]),
          ],
        },
        {
          range: 'Walmart!A1',
          values: [
            ['UPC', 'Product Name', 'Country', 'SKU', 'Date'],
            ...walmartRows.map((r) => [r[0], r[1], r[2], r[4], r[6]]),
          ],
        },
        {
          range: 'Users_Permissions!A1',
          values: [
            ['Google_Email', 'Full_Name', 'Role', 'Status', 'Added_By', 'Date_Added'],
            ...permissionRows,
          ],
        },
        {
          range: 'Audit_Log!A1',
          values: [
            ['Timestamp', 'Action_Type', 'User_Email', 'UPC_Code', 'Details', 'Result'],
            ...auditRows,
          ],
        },
      ],
    }),
  });

  return {
    spreadsheetId,
    spreadsheetUrl,
    title,
  };
}

export interface SheetWriteResult {
  success: boolean;
  requiresAuth?: boolean;
  error?: string;
  tabName?: string;
}

export interface SheetDeleteResult {
  success: boolean;
  requiresAuth?: boolean;
  notFound?: boolean;
  error?: string;
  tabName?: string;
  deletedCount?: number;
}

export async function isGoogleSheetsAuthorized(): Promise<boolean> {
  const token = await getAccessToken();
  return Boolean(token);
}

export function findMatchingExistingTab(
  existingTitles: string[],
  targetTabName: string
): string | null {
  if (!existingTitles || existingTitles.length === 0) return null;

  const cleanTarget = targetTabName.toLowerCase().replace(/[^a-z0-9]/g, '');

  // 1. Direct exact or normalized match
  for (const t of existingTitles) {
    const cleanExisting = t.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanExisting === cleanTarget) {
      return t;
    }
  }

  // 2. Domain-based fuzzy match for UPC pool tabs (e.g. "UPC", "🔒 UPC", "UPC Pull", etc.)
  if (
    cleanTarget === 'upc' ||
    cleanTarget.includes('upc') ||
    cleanTarget.includes('pool') ||
    cleanTarget.includes('barcode')
  ) {
    const poolKeywords = [
      'upc',
      'upc_pool',
      'upcpool',
      'upc pool',
      'upc pull',
      'upc_pull',
      'upcpull',
      'pool',
      'barcodes',
      'inventory',
      'master upc',
    ];
    for (const t of existingTitles) {
      const cleanExisting = t.toLowerCase().replace(/[^a-z0-9]/g, '');
      for (const kw of poolKeywords) {
        const cleanKw = kw.replace(/[^a-z0-9]/g, '');
        if (cleanExisting === cleanKw || cleanExisting.includes(cleanKw)) {
          return t;
        }
      }
    }
  }

  // 3. Domain-based match for Amazon tab
  if (cleanTarget.includes('amazon') || cleanTarget.includes('amz')) {
    for (const t of existingTitles) {
      const cleanExisting = t.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cleanExisting.includes('amazon') || cleanExisting.includes('amz')) {
        return t;
      }
    }
  }

  // 4. Domain-based match for Walmart tab
  if (cleanTarget.includes('walmart') || cleanTarget.includes('wmt')) {
    for (const t of existingTitles) {
      const cleanExisting = t.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cleanExisting.includes('walmart') || cleanExisting.includes('wmt')) {
        return t;
      }
    }
  }

  // 5. Domain-based match for Users & Permissions tab
  if (
    cleanTarget.includes('user') ||
    cleanTarget.includes('permission') ||
    cleanTarget.includes('people') ||
    cleanTarget.includes('role')
  ) {
    for (const t of existingTitles) {
      const cleanExisting = t.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (
        cleanExisting.includes('user') ||
        cleanExisting.includes('permission') ||
        cleanExisting.includes('people') ||
        cleanExisting.includes('role') ||
        cleanExisting.includes('team')
      ) {
        return t;
      }
    }
  }

  // 6. Domain-based match for Audit Log tab
  if (cleanTarget.includes('audit') || cleanTarget.includes('log')) {
    for (const t of existingTitles) {
      const cleanExisting = t.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (
        cleanExisting.includes('audit') ||
        cleanExisting.includes('log') ||
        cleanExisting.includes('history')
      ) {
        return t;
      }
    }
  }

  return null;
}

export async function ensureTabExists(
  spreadsheetId: string,
  tabName: string,
  defaultHeaders: string[],
  token: string
): Promise<string> {
  try {
    const metaRes = await fetch(`${SHEETS_API_BASE}/${spreadsheetId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!metaRes.ok) return tabName;
    const metaData = await metaRes.json();
    const existingTitles: string[] =
      metaData.sheets?.map(
        (s: { properties?: { title?: string } }) => s.properties?.title || ''
      ) || [];

    const matchedExisting = findMatchingExistingTab(existingTitles, tabName);
    if (matchedExisting) {
      return matchedExisting;
    }

    // Tab does not exist, create it with frozen header row
    await fetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: tabName,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          },
        ],
      }),
    });

    if (defaultHeaders.length > 0) {
      await fetch(
        `${SHEETS_API_BASE}/${spreadsheetId}/values/'${encodeURIComponent(tabName)}'!A1:Z1?valueInputOption=USER_ENTERED`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            values: [defaultHeaders],
          }),
        }
      );
    }
    return tabName;
  } catch (err) {
    console.warn(`Could not verify or create tab ${tabName}:`, err);
    return tabName;
  }
}

function columnIndexToLetter(colIdx: number): string {
  let n = colIdx + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'D';
}

/**
 * Safely updates ONLY the single Status cell for the matched UPC row in the pool tab
 * using Google Sheets values.update (PUT). Never clears, deletes, or overwrites other rows.
 */
export async function updateUpcPoolStatusInGoogleSheet(
  spreadsheetId: string,
  upcCode: string,
  newStatus: 'Available' | 'Assigned',
  passedToken?: string
): Promise<SheetWriteResult> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const token = passedToken || (await getAccessToken());
  if (!cleanId) {
    return { success: false, error: 'No Google Sheet connected.' };
  }
  if (!token) {
    return {
      success: false,
      requiresAuth: true,
      error: 'Google authorization required to update UPC status in your Google Sheet.',
    };
  }
  if (!upcCode) {
    return { success: false, error: 'Missing UPC code.' };
  }

  try {
    const poolTab = await ensureTabExists(
      cleanId,
      'UPC_Pool',
      ['UPC_Code', 'Batch_Notes', 'Date_Added', 'Status'],
      token
    );
    const escapedTab = poolTab.replace(/'/g, "''");

    // Read A:Z with UNFORMATTED_VALUE to locate exact row & Status column without modifying anything
    const rangeParam = encodeURIComponent(`'${escapedTab}'!A:Z`);
    const res = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/${rangeParam}?valueRenderOption=UNFORMATTED_VALUE`,
      {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (res.status === 401) {
      clearAccessToken();
      return {
        success: false,
        requiresAuth: true,
        error: 'Google OAuth session expired. Please re-authorize Google Sheets access.',
      };
    }
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return {
        success: false,
        error: errJson?.error?.message || `Google Sheets read error (${res.status})`,
      };
    }

    const data = await res.json();
    const rows: unknown[][] = data.values || [];
    if (rows.length === 0) {
      return { success: true, tabName: poolTab };
    }

    const headerRow = (rows[0] || []).map((h) => String(h || '').trim().toLowerCase());
    let statusColIdx = headerRow.findIndex(
      (h) => h.includes('status') || h.includes('state')
    );
    if (statusColIdx === -1) {
      statusColIdx = 3; // Default Column D
    }

    const rowIndex = rows.findIndex(
      (r) => Array.isArray(r) && r.some((cell) => barcodesMatch(cell, upcCode))
    );
    if (rowIndex === -1) {
      // UPC not present in pool tab (e.g., manual entry or already expanded) — safe no-op
      return { success: true, tabName: poolTab };
    }

    const targetRow = rowIndex + 1;
    const statusColLetter = columnIndexToLetter(statusColIdx);
    const cellRange = encodeURIComponent(`'${escapedTab}'!${statusColLetter}${targetRow}`);
    const updateRes = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/${cellRange}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [[newStatus]],
        }),
      }
    );

    if (updateRes.status === 401) {
      clearAccessToken();
      return {
        success: false,
        requiresAuth: true,
        error: 'Google OAuth session expired. Please re-authorize Google Sheets access.',
      };
    }
    if (!updateRes.ok) {
      const errJson = await updateRes.json().catch(() => null);
      return {
        success: false,
        error: errJson?.error?.message || `Google Sheets update error (${updateRes.status})`,
      };
    }

    return { success: true, tabName: poolTab };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Failed to update UPC status in Google Sheet',
    };
  }
}

const poolDeleteQueue = new Map<string, Promise<unknown>>();

function enqueuePoolDelete<T>(spreadsheetId: string, fn: () => Promise<T>): Promise<T> {
  const prev = poolDeleteQueue.get(spreadsheetId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  poolDeleteQueue.set(spreadsheetId, next);
  return next;
}

/**
 * Deletes one or more assigned/purged UPC code rows from the UPC sheet tab in Google Sheets
 * in a single serialized bottom-to-top batch so row indices never drift.
 */
export async function deleteUpcRowsFromPoolSheet(
  spreadsheetId: string,
  upcCodes: string[]
): Promise<SheetDeleteResult> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const targets = upcCodes.map((u) => String(u || '').trim()).filter(Boolean);
  if (!cleanId) {
    return { success: false, error: 'No Google Sheet connected.' };
  }
  if (targets.length === 0) {
    return { success: true, deletedCount: 0 };
  }

  return enqueuePoolDelete(cleanId, async (): Promise<SheetDeleteResult> => {
    const token = await getAccessToken();
    if (!token) {
      return {
        success: false,
        requiresAuth: true,
        error: 'Google Sheets OAuth authorization required to delete rows from your Google Sheet.',
      };
    }

    try {
      const metaRes = await fetch(`${SHEETS_API_BASE}/${cleanId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (metaRes.status === 401) {
        clearAccessToken();
        return {
          success: false,
          requiresAuth: true,
          error: 'Google OAuth session expired. Please re-authorize Google Sheets access.',
        };
      }
      if (!metaRes.ok) {
        const errJson = await metaRes.json().catch(() => null);
        return {
          success: false,
          error: errJson?.error?.message || `Google Sheets metadata error (${metaRes.status})`,
        };
      }
      const metaData = await metaRes.json();
      const sheets: Array<{ properties: { sheetId: number; title: string } }> =
        metaData.sheets || [];

      const nonSystemSheets = sheets.filter(
        (s) => !isNonPoolSystemTab(s.properties.title || '')
      );
      if (nonSystemSheets.length === 0) {
        return { success: false, notFound: true, error: 'No UPC pool tab found in Google Sheet.' };
      }

      // Prioritize explicit UPC/Pool/Barcode/Inventory tabs first, then any remaining non-system tabs
      const preferredSheets = nonSystemSheets.filter((s) => {
        const clean = (s.properties.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return (
          clean === 'upc' ||
          clean.includes('upc') ||
          clean.includes('pool') ||
          clean.includes('barcode') ||
          clean.includes('inventory')
        );
      });
      const fallbackSheets = nonSystemSheets.filter((s) => !preferredSheets.includes(s));
      const orderedCandidateSheets = [...preferredSheets, ...fallbackSheets];

      let totalDeleted = 0;
      let lastTabName: string | undefined;
      let lastWriteError: string | undefined;
      let hitAuthError = false;

      for (const upcSheet of orderedCandidateSheets) {
        const poolTabTitle = upcSheet.properties.title;
        const sheetId = upcSheet.properties.sheetId;
        const escapedTitle = poolTabTitle.replace(/'/g, "''");

        // Fetch full A:Z with UNFORMATTED_VALUE so numeric UPCs are never truncated by scientific notation
        const rangeParam = encodeURIComponent(`'${escapedTitle}'!A:Z`);
        const valsRes = await fetch(
          `${SHEETS_API_BASE}/${cleanId}/values/${rangeParam}?valueRenderOption=UNFORMATTED_VALUE`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (valsRes.status === 401) {
          clearAccessToken();
          hitAuthError = true;
          break;
        }
        if (!valsRes.ok) continue;

        const valsData = await valsRes.json();
        const rows: unknown[][] = valsData.values || [];

        const matchingIndices: number[] = [];
        rows.forEach((row, idx) => {
          if (!row || row.length === 0) return;
          const rowHasAnyTarget = row.some((cell) =>
            targets.some((t) => barcodesMatch(cell, t))
          );
          if (rowHasAnyTarget) {
            matchingIndices.push(idx);
          }
        });

        if (matchingIndices.length === 0) continue;

        // Sort descending so deleting bottom-to-top preserves earlier indices
        matchingIndices.sort((a, b) => b - a);

        const deleteRequests = matchingIndices.map((rowIndex) => ({
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: rowIndex,
              endIndex: rowIndex + 1,
            },
          },
        }));

        const delRes = await fetch(`${SHEETS_API_BASE}/${cleanId}:batchUpdate`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ requests: deleteRequests }),
        });

        if (delRes.status === 401) {
          clearAccessToken();
          hitAuthError = true;
          break;
        }

        if (delRes.ok) {
          totalDeleted += matchingIndices.length;
          lastTabName = poolTabTitle;
        } else {
          const delErr = await delRes.json().catch(() => null);
          const delErrMsg =
            delErr?.error?.message || `Google Sheets delete error (${delRes.status})`;

          // Fallback: if deleting the last non-frozen row is blocked by Google Sheets, clear its cells
          let clearedCount = 0;
          for (const rowIndex of matchingIndices) {
            const rowNum = rowIndex + 1;
            const clearRange = encodeURIComponent(`'${escapedTitle}'!A${rowNum}:Z${rowNum}`);
            const clearRes = await fetch(
              `${SHEETS_API_BASE}/${cleanId}/values/${clearRange}:clear`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                },
              }
            );
            if (clearRes.status === 401) {
              clearAccessToken();
              hitAuthError = true;
              break;
            }
            if (clearRes.ok) {
              clearedCount += 1;
            } else {
              const clearErr = await clearRes.json().catch(() => null);
              lastWriteError = clearErr?.error?.message || delErrMsg;
            }
          }

          if (hitAuthError) break;

          if (clearedCount > 0) {
            totalDeleted += clearedCount;
            lastTabName = poolTabTitle;
          } else {
            lastWriteError = lastWriteError || delErrMsg;
          }
        }

        // If we found and handled matches in a preferred UPC tab, stop before scanning unrelated fallback tabs
        if (preferredSheets.includes(upcSheet) && totalDeleted > 0) {
          break;
        }
      }

      if (hitAuthError) {
        return {
          success: false,
          requiresAuth: true,
          error: 'Google OAuth session expired. Please re-authorize Google Sheets access.',
        };
      }

      if (totalDeleted > 0) {
        return {
          success: true,
          deletedCount: totalDeleted,
          tabName: lastTabName,
        };
      }

      if (lastWriteError) {
        return {
          success: false,
          error: lastWriteError,
        };
      }

      return {
        success: false,
        notFound: true,
        error: `UPC was not found in the Google Sheet UPC tab.`,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to delete UPC row from Google Sheet',
      };
    }
  });
}

/**
 * Deletes the assigned or purged UPC code row from the UPC sheet tab in Google Sheets
 * so the barcode is removed from reserve inventory upon allocation or purge.
 */
export async function deleteUpcRowFromPoolSheet(
  spreadsheetId: string,
  upcCode: string
): Promise<SheetDeleteResult> {
  return deleteUpcRowsFromPoolSheet(spreadsheetId, [upcCode]);
}

export async function appendListingRowToGoogleSheet(
  spreadsheetId: string,
  listing: MarketplaceListing
): Promise<SheetWriteResult> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  if (!cleanId) {
    return { success: false, error: 'No Google Sheet connected. Paste your sheet link in Sheet Settings.' };
  }

  const token = await getAccessToken();
  if (!token) {
    return {
      success: false,
      requiresAuth: true,
      error: 'Google authorization required. Please click "Authorize Google Account" to save directly into your Google Sheet.',
    };
  }

  try {
    const targetTabName = listing.platform === 'Amazon' ? 'Amazon' : 'Walmart';
    // 5 headers requested by user: UPC | Product Name | Country | SKU | Date
    const defaultHeaders = ['UPC', 'Product Name', 'Country', 'SKU', 'Date'];

    const tabName = await ensureTabExists(cleanId, targetTabName, defaultHeaders, token);

    // Verify if row 1 has headers; if empty, write the standard headers into A1:E1
    try {
      const headerCheck = await fetch(
        `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A1:E1`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (headerCheck.ok) {
        const hData = await headerCheck.json();
        if (
          !hData.values ||
          hData.values.length === 0 ||
          !hData.values[0] ||
          hData.values[0].length === 0
        ) {
          await fetch(
            `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A1:E1?valueInputOption=USER_ENTERED`,
            {
              method: 'PUT',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ values: [defaultHeaders] }),
            }
          );
        }
      }
    } catch {
      // Non-fatal header check
    }

    // SKU is ONLY applicable for Walmart UPC codes (manual entry); Amazon has no SKU!
    const rowValues = [
      listing.upcCode,
      listing.listingName,
      listing.marketplace,
      listing.platform === 'Walmart' ? listing.sku : '',
      listing.dateAssigned,
    ];

    const res = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A:E:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [rowValues],
        }),
      }
    );

    if (!res.ok) {
      if (res.status === 401) {
        clearAccessToken();
        return {
          success: false,
          requiresAuth: true,
          error: 'Google OAuth session expired. Please re-authorize Google Sheets access.',
        };
      }
      const errJson = await res.json().catch(() => null);
      const errMsg = errJson?.error?.message || `Google Sheets API error (${res.status})`;
      return { success: false, error: errMsg };
    }

    return { success: true, tabName };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Network error writing listing to Google Sheet',
    };
  }
}

/**
 * Adds or updates the 5 standard headers (UPC | Product Name | Country | SKU | Date)
 * on row 1 of both 'Amazon' and 'Walmart' tabs in the connected Google Sheet.
 */
export async function ensureMarketplaceTabHeaders(
  spreadsheetId: string
): Promise<{ success: boolean; message: string }> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const token = await getAccessToken();
  if (!token || !cleanId) {
    return {
      success: false,
      message: 'Google authorization required to write headers to Google Sheet.',
    };
  }

  const standardHeaders = ['UPC', 'Product Name', 'Country', 'SKU', 'Date'];

  try {
    const amazonTab = await ensureTabExists(cleanId, 'Amazon', standardHeaders, token);
    const walmartTab = await ensureTabExists(cleanId, 'Walmart', standardHeaders, token);

    const updateRes = await fetch(`${SHEETS_API_BASE}/${cleanId}/values:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `'${amazonTab}'!A1:E1`,
            values: [standardHeaders],
          },
          {
            range: `'${walmartTab}'!A1:E1`,
            values: [standardHeaders],
          },
        ],
      }),
    });

    if (!updateRes.ok) {
      const errData = await updateRes.json().catch(() => null);
      return {
        success: false,
        message: errData?.error?.message || 'Could not update sheet headers',
      };
    }

    return {
      success: true,
      message:
        "Successfully added standard headers (UPC | Product Name | Country | SKU | Date) to 'Amazon' and 'Walmart' tabs!",
    };
  } catch (err) {
    return {
      success: false,
      message: err instanceof Error ? err.message : 'Failed to write headers to Google Sheet',
    };
  }
}

export async function appendAuditRowToGoogleSheet(
  spreadsheetId: string,
  log: AuditLogEntry
): Promise<boolean> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const token = await getAccessToken();
  if (!token || !cleanId) return false;

  try {
    const tabName = await ensureTabExists(
      cleanId,
      'Audit_Log',
      ['Timestamp', 'Action_Type', 'User_Email', 'UPC_Code', 'Details', 'Result'],
      token
    );

    const res = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A:F:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [
            [
              log.timestamp,
              log.actionType,
              log.userEmail,
              log.upcCode,
              log.details,
              log.result,
            ],
          ],
        }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function appendUserPermissionToGoogleSheet(
  spreadsheetId: string,
  permission: UserPermission
): Promise<boolean> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const token = await getAccessToken();
  if (!token || !cleanId) return false;

  try {
    const tabName = await ensureTabExists(
      cleanId,
      'Users_Permissions',
      ['Google_Email', 'Full_Name', 'Role', 'Status', 'Added_By', 'Date_Added'],
      token
    );

    const res = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A:F:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [
            [
              permission.googleEmail,
              permission.fullName,
              permission.role,
              permission.status,
              permission.addedBy,
              permission.dateAdded,
            ],
          ],
        }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function updateUserPermissionInGoogleSheet(
  spreadsheetId: string,
  email: string,
  newRole: UserRole,
  newStatus: UserAccessStatus
): Promise<boolean> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const token = await getAccessToken();
  if (!token || !cleanId || !email) return false;

  try {
    const tabName = await ensureTabExists(
      cleanId,
      'Users_Permissions',
      ['Google_Email', 'Full_Name', 'Role', 'Status', 'Added_By', 'Date_Added'],
      token
    );

    const res = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A:F`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) return false;
    const data = await res.json();
    const rows: string[][] = data.values || [];

    const targetEmail = email.trim().toLowerCase();
    const rowIndex = rows.findIndex(
      (r) => r[0] && r[0].trim().toLowerCase() === targetEmail
    );
    if (rowIndex === -1) return false;

    const rowNum = rowIndex + 1;
    const updateRes = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!C${rowNum}:D${rowNum}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [[newRole, newStatus]],
        }),
      }
    );
    return updateRes.ok;
  } catch (err) {
    console.warn('Error updating user permission in Google Sheet:', err);
    return false;
  }
}

export async function deleteUserPermissionFromGoogleSheet(
  spreadsheetId: string,
  email: string
): Promise<boolean> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const token = await getAccessToken();
  if (!token || !cleanId || !email) return false;

  try {
    const metaRes = await fetch(`${SHEETS_API_BASE}/${cleanId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!metaRes.ok) return false;
    const metaData = await metaRes.json();
    const sheets: Array<{ properties: { sheetId: number; title: string } }> =
      metaData.sheets || [];

    const permSheet = sheets.find((s) => {
      const clean = s.properties.title.toLowerCase().replace(/[^a-z0-9]/g, '');
      return clean.includes('user') || clean.includes('permission');
    });

    if (!permSheet) return false;

    const tabTitle = permSheet.properties.title;
    const sheetId = permSheet.properties.sheetId;

    const valsRes = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabTitle)}'!A:A`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!valsRes.ok) return false;
    const valsData = await valsRes.json();
    const rows: string[][] = valsData.values || [];

    const targetEmail = email.trim().toLowerCase();
    const rowIndex = rows.findIndex(
      (r) => r[0] && r[0].trim().toLowerCase() === targetEmail
    );
    if (rowIndex === -1) return false;

    const delRes = await fetch(`${SHEETS_API_BASE}/${cleanId}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId,
                dimension: 'ROWS',
                startIndex: rowIndex,
                endIndex: rowIndex + 1,
              },
            },
          },
        ],
      }),
    });

    return delRes.ok;
  } catch (err) {
    console.warn('Error deleting user permission from Google Sheet:', err);
    return false;
  }
}

export async function appendUpcPoolRowToGoogleSheet(
  spreadsheetId: string,
  poolItem: UpcPoolItem
): Promise<SheetWriteResult> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  if (!cleanId) {
    return {
      success: false,
      error: 'No Google Sheet connected. Paste your sheet link in Sheet Settings first.',
    };
  }

  const token = await getAccessToken();
  if (!token) {
    return {
      success: false,
      requiresAuth: true,
      error: 'Google authorization required. Please click "Authorize Google Account" to append barcodes to your Google Sheet.',
    };
  }

  try {
    const tabName = await ensureTabExists(
      cleanId,
      'UPC_Pool',
      ['UPC_Code', 'Batch_Notes', 'Date_Added', 'Status'],
      token
    );

    const res = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A:D:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [
            [
              poolItem.upcCode,
              poolItem.batchNotes,
              poolItem.dateAdded,
              poolItem.status,
            ],
          ],
        }),
      }
    );

    if (!res.ok) {
      if (res.status === 401) {
        clearAccessToken();
        return {
          success: false,
          requiresAuth: true,
          error: 'Google OAuth session expired. Please re-authorize Google Sheets access.',
        };
      }
      const errJson = await res.json().catch(() => null);
      const errMsg = errJson?.error?.message || `Google Sheets API error (${res.status})`;
      return { success: false, error: errMsg };
    }

    return { success: true, tabName };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Network error writing barcode to Google Sheet',
    };
  }
}

/**
 * Pushes any local barcodes and listings to the connected Google Sheet
 * when Google OAuth authorization is established.
 */
export async function syncAllPendingLocalDataToGoogleSheet(
  spreadsheetId: string,
  poolItems: UpcPoolItem[],
  listings: MarketplaceListing[]
): Promise<{ addedPool: number; addedListings: number; error?: string }> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const token = await getAccessToken();
  if (!cleanId || !token) {
    return { addedPool: 0, addedListings: 0, error: 'Google Sheet OAuth token required.' };
  }

  try {
    // 1. Fetch current remote pool barcodes
    const poolTab = await ensureTabExists(
      cleanId,
      'UPC_Pool',
      ['UPC_Code', 'Batch_Notes', 'Date_Added', 'Status'],
      token
    );
    const poolRes = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(poolTab)}'!A:A`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const existingPoolRows: string[][] = poolRes.ok ? (await poolRes.json()).values || [] : [];
    const remotePoolCells = existingPoolRows.map((r) => (r[0] || '').trim()).filter(Boolean);

    // Filter local pool items: only newly added Available items that are NOT in listings and NOT already in the sheet
    const poolToAppend = poolItems.filter(
      (p) =>
        p.status === 'Available' &&
        p.batchId !== 'Live Sheet Sync' &&
        !listings.some((l) => barcodesMatch(l.upcCode, p.upcCode)) &&
        !remotePoolCells.some((cell) => barcodesMatch(cell, p.upcCode))
    );

    if (poolToAppend.length > 0) {
      const rows = poolToAppend.map((p) => [
        p.upcCode,
        p.batchNotes,
        p.dateAdded,
        p.status,
      ]);
      await fetch(
        `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(poolTab)}'!A:D:append?valueInputOption=USER_ENTERED`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ values: rows }),
        }
      );
    }

    // 2. Fetch current remote listings for Amazon and Walmart
    const amzTab = await ensureTabExists(
      cleanId,
      'Amazon',
      ['UPC', 'Product Name', 'Country', 'SKU', 'Date'],
      token
    );
    const wmtTab = await ensureTabExists(
      cleanId,
      'Walmart',
      ['UPC', 'Product Name', 'Country', 'SKU', 'Date'],
      token
    );

    const amzRes = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(amzTab)}'!A:E`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const existingAmzRows: string[][] = amzRes.ok ? (await amzRes.json()).values || [] : [];
    const remoteAmzSet = new Set(
      existingAmzRows.map((r) => `${normalizeBarcode(r[0])}_${(r[2] || 'US').trim().toUpperCase()}`)
    );

    const wmtRes = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(wmtTab)}'!A:E`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const existingWmtRows: string[][] = wmtRes.ok ? (await wmtRes.json()).values || [] : [];
    const remoteWmtSet = new Set(
      existingWmtRows.map((r) => `${normalizeBarcode(r[0])}_${(r[2] || 'US').trim().toUpperCase()}`)
    );

    const amzToAppend = listings.filter(
      (l) => l.platform === 'Amazon' && !remoteAmzSet.has(`${normalizeBarcode(l.upcCode)}_${l.marketplace.toUpperCase()}`)
    );
    const wmtToAppend = listings.filter(
      (l) => l.platform === 'Walmart' && !remoteWmtSet.has(`${normalizeBarcode(l.upcCode)}_${l.marketplace.toUpperCase()}`)
    );

    if (amzToAppend.length > 0) {
      await fetch(
        `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(amzTab)}'!A:E:append?valueInputOption=USER_ENTERED`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            values: amzToAppend.map((l) => [
              l.upcCode,
              l.listingName,
              l.marketplace,
              '',
              l.dateAssigned,
            ]),
          }),
        }
      );
    }

    if (wmtToAppend.length > 0) {
      await fetch(
        `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(wmtTab)}'!A:E:append?valueInputOption=USER_ENTERED`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            values: wmtToAppend.map((l) => [
              l.upcCode,
              l.listingName,
              l.marketplace,
              l.sku || '',
              l.dateAssigned,
            ]),
          }),
        }
      );
    }

    // Safe-write policy: never delete rows from the UPC pool tab automatically.
    return {
      addedPool: poolToAppend.length,
      addedListings: amzToAppend.length + wmtToAppend.length,
    };
  } catch (err) {
    return {
      addedPool: 0,
      addedListings: 0,
      error: err instanceof Error ? err.message : 'Sync failed',
    };
  }
}

/**
 * Deletes a listing row from the specified marketplace tab (Amazon or Walmart) in Google Sheets
 * when a duplicate is resolved / blocked.
 */
export async function deleteListingRowFromSheet(
  spreadsheetId: string,
  platform: PlatformType,
  targetUpc: string,
  targetName?: string
): Promise<boolean> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const token = await getAccessToken();
  if (!cleanId || !token || !targetUpc) return false;

  try {
    const metaRes = await fetch(`${SHEETS_API_BASE}/${cleanId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!metaRes.ok) return false;
    const metaData = await metaRes.json();
    const sheets: Array<{ properties: { sheetId: number; title: string } }> =
      metaData.sheets || [];

    const tabTitle = platform === 'Walmart' ? 'Walmart' : 'Amazon';
    const targetSheet = sheets.find(
      (s) => s.properties.title.toLowerCase() === tabTitle.toLowerCase()
    );
    if (!targetSheet) return false;

    const sheetId = targetSheet.properties.sheetId;
    const tabName = targetSheet.properties.title;

    // Fetch all values from tab to find exact row
    const valuesRes = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A:E`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!valuesRes.ok) return false;
    const valuesData = await valuesRes.json();
    const rows: string[][] = valuesData.values || [];

    const cleanTargetUpc = normalizeBarcode(targetUpc);
    
    let foundRowIndex = -1;
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const cellUpc = normalizeBarcode(r[0]);
      if (cellUpc === cleanTargetUpc) {
        if (!targetName || !r[1] || r[1].trim().toLowerCase() === targetName.trim().toLowerCase()) {
          foundRowIndex = i; // 0-based index in rows array
          break;
        }
      }
    }

    if (foundRowIndex === -1 && rows.length > 1) {
      foundRowIndex = rows.findIndex((r, idx) => idx > 0 && normalizeBarcode(r[0]) === cleanTargetUpc);
    }

    if (foundRowIndex === -1) return false;

    const rowIndex = foundRowIndex;

    const delRes = await fetch(`${SHEETS_API_BASE}/${cleanId}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: sheetId,
                dimension: 'ROWS',
                startIndex: rowIndex,
                endIndex: rowIndex + 1,
              },
            },
          },
        ],
      }),
    });

    return delRes.ok;
  } catch (err) {
    console.warn('Error deleting row from Google Sheet:', err);
    return false;
  }
}

export async function updateListingRowInSheet(
  spreadsheetId: string,
  listing: MarketplaceListing
): Promise<SheetWriteResult> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  if (!cleanId) {
    return { success: false, error: 'No Google Sheet connected.' };
  }
  const token = await getAccessToken();
  if (!token) {
    return {
      success: false,
      requiresAuth: true,
      error: 'Google authorization required. Please click "Authorize Google Account" to update rows in your Google Sheet.',
    };
  }

  try {
    const metaRes = await fetch(`${SHEETS_API_BASE}/${cleanId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!metaRes.ok) return { success: false, error: 'Could not fetch spreadsheet metadata.' };
    const metaData = await metaRes.json();
    const sheets: Array<{ properties: { sheetId: number; title: string } }> =
      metaData.sheets || [];

    const tabTitle = listing.platform === 'Walmart' ? 'Walmart' : 'Amazon';
    const targetSheet = sheets.find(
      (s) => s.properties.title.toLowerCase() === tabTitle.toLowerCase()
    );
    if (!targetSheet) {
      return { success: false, error: `Tab ${tabTitle} not found in Google Sheet.` };
    }

    const tabName = targetSheet.properties.title;
    let targetRowNumber = listing.sheetRow;

    if (!targetRowNumber || targetRowNumber < 2) {
      const valuesRes = await fetch(
        `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A:E`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (valuesRes.ok) {
        const valuesData = await valuesRes.json();
        const rows: string[][] = valuesData.values || [];
        const cleanTargetUpc = normalizeBarcode(listing.upcCode);
        const foundIdx = rows.findIndex((r, idx) => idx > 0 && normalizeBarcode(r[0]) === cleanTargetUpc);
        if (foundIdx !== -1) {
          targetRowNumber = foundIdx + 1;
        } else {
          targetRowNumber = rows.length + 1;
        }
      } else {
        targetRowNumber = 2;
      }
    }

    const rowValues = [
      listing.upcCode,
      listing.listingName,
      listing.marketplace,
      listing.platform === 'Walmart' ? listing.sku : '',
      listing.dateAssigned,
    ];

    const updateRes = await fetch(
      `${SHEETS_API_BASE}/${cleanId}/values/'${encodeURIComponent(tabName)}'!A${targetRowNumber}:E${targetRowNumber}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [rowValues],
        }),
      }
    );

    if (!updateRes.ok) {
      const errJson = await updateRes.json().catch(() => null);
      return { success: false, error: errJson?.error?.message || 'Failed to update row in sheet' };
    }

    return { success: true, tabName };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Network error updating Google Sheet row',
    };
  }
}


