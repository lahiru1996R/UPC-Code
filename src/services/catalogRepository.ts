import { User } from 'firebase/auth';
import { auth } from '../firebase';
import {
  SheetConfig,
  UpcPoolItem,
  MarketplaceListing,
  UserPermission,
  AuditLogEntry,
  PlatformType,
  MarketplaceCode,
  UserRole,
  UserAccessStatus,
  ActiveConflict,
} from '../types';
import {
  LiveSheetPullResult,
  updateListingRowInSheet,
  SheetWriteResult,
  pullFullCatalogFromGoogleSheet,
  fetchUsersPermissionsFromGoogleSheet,
  barcodesMatch,
  buildBarcodeLookupSet,
  isBarcodeInLookupSet,
} from './googleSheetsService';

export const WORKSPACE_ID = 'enterprise_core';

export const DEFAULT_INITIAL_SPREADSHEET_ID =
  '11xa4tX4Xxrg2tB0Ns_j_6sEOuzB7p95BsyMp6QAiIEY';
export const DEFAULT_INITIAL_SHEET_URL = `https://docs.google.com/spreadsheets/d/${DEFAULT_INITIAL_SPREADSHEET_ID}/edit`;

export const INITIAL_SUPER_ADMIN_EMAIL = (
  import.meta.env.VITE_INITIAL_SUPER_ADMIN_EMAIL || 'lahirurkapruka@gmail.com'
)
  .trim()
  .toLowerCase();

function parseEmailListEnv(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  return raw
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes('@'));
}

// Master Admin Bypass: recognized immediately upon Google Sign-In even before any Google Sheet is connected
export const ALLOWED_ADMIN_EMAILS: ReadonlySet<string> = new Set([
  INITIAL_SUPER_ADMIN_EMAIL,
  'lahirurkapruka@gmail.com',
  'lahirurodrigo.ds@gmail.com',
  ...parseEmailListEnv(import.meta.env.VITE_ALLOWED_ADMIN_EMAILS),
]);

export const ALLOWED_MEMBER_EMAILS: ReadonlySet<string> = new Set(
  parseEmailListEnv(import.meta.env.VITE_ALLOWED_MEMBER_EMAILS)
);

const SHEET_CONFIG_STORAGE_KEY = 'upc_flow_sheet_config_v2';
const CONNECTED_SHEET_ID_STORAGE_KEY = 'upc_flow_connected_sheet_id';
const POOL_ORDER_STORAGE_KEY = 'upc_flow_pool_order_v1';
const PERMISSIONS_STORAGE_KEY = 'upc_flow_permissions_v1';

export function emailToDocId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 120);
}

export function generateStandardSku(
  platform: PlatformType,
  title: string,
  marketplace: MarketplaceCode,
  year: number = 2026
): string {
  const prefix = platform === 'Amazon' ? 'AMZ' : 'WMT';
  const cleanedWords = title
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  let keyword = 'ITEM';
  if (cleanedWords.length >= 2) {
    keyword = (cleanedWords[0].slice(0, 6) + cleanedWords[1].slice(0, 6)).slice(0, 12);
  } else if (cleanedWords.length === 1) {
    keyword = cleanedWords[0].slice(0, 12);
  }
  return `${prefix}-${keyword}-${year}-${marketplace}`;
}

export interface ConflictValidationResult {
  isValid: boolean;
  statusLabel: 'Safe to Assign' | 'Conflict Detected in Sheet' | 'Cross-Marketplace Expansion Ready';
  conflictType: 'NONE' | 'SAME_PLATFORM_MARKETPLACE_UPC' | 'DUPLICATE_ASIN_ID';
  message: string;
  conflictingRecord?: MarketplaceListing;
  reusableMatches: MarketplaceListing[];
}

export function validateMultiChannelAllocation(
  upcCode: string,
  platform: PlatformType,
  marketplace: MarketplaceCode,
  itemId: string,
  allListings: MarketplaceListing[],
  excludeListingId?: string
): ConflictValidationResult {
  const cleanUpc = upcCode.trim();
  const cleanItemId = itemId.trim().toUpperCase();

  if (!cleanUpc) {
    return {
      isValid: true,
      statusLabel: 'Safe to Assign',
      conflictType: 'NONE',
      message: 'Connect a Google Sheet or add UPC barcodes to the pool to begin allocation.',
      reusableMatches: [],
    };
  }

  const activeListings = allListings.filter(
    (l) => l.id !== excludeListingId && l.status !== 'Blocked'
  );

  const sameChannelUpcMatch = activeListings.find(
    (l) =>
      l.upcCode === cleanUpc &&
      l.platform === platform &&
      l.marketplace === marketplace
  );

  if (sameChannelUpcMatch) {
    return {
      isValid: false,
      statusLabel: 'Conflict Detected in Sheet',
      conflictType: 'SAME_PLATFORM_MARKETPLACE_UPC',
      message: `Hard Block: UPC ${cleanUpc} is already assigned to ${platform} ${marketplace} on ${sameChannelUpcMatch.itemId} (${sameChannelUpcMatch.sku}, Row ${sameChannelUpcMatch.sheetRow}).`,
      conflictingRecord: sameChannelUpcMatch,
      reusableMatches: activeListings.filter((l) => l.upcCode === cleanUpc),
    };
  }

  if (cleanItemId) {
    const sameAsinDiffUpc = activeListings.find(
      (l) =>
        l.platform === platform &&
        l.marketplace === marketplace &&
        l.itemId.toUpperCase() === cleanItemId &&
        l.upcCode !== cleanUpc
    );
    if (sameAsinDiffUpc) {
      return {
        isValid: false,
        statusLabel: 'Conflict Detected in Sheet',
        conflictType: 'DUPLICATE_ASIN_ID',
        message: `ASIN/ID Conflict in Sheet: ${cleanItemId} on ${platform} ${marketplace} is already bound to UPC ${sameAsinDiffUpc.upcCode} (Row ${sameAsinDiffUpc.sheetRow}).`,
        conflictingRecord: sameAsinDiffUpc,
        reusableMatches: activeListings.filter((l) => l.upcCode === cleanUpc),
      };
    }
  }

  const reusableMatches = activeListings.filter((l) => l.upcCode === cleanUpc);
  if (reusableMatches.length > 0) {
    const channels = reusableMatches
      .map((m) => `${m.platform} ${m.marketplace}`)
      .join(', ');
    return {
      isValid: true,
      statusLabel: 'Cross-Marketplace Expansion Ready',
      conflictType: 'NONE',
      message: `Multi-Channel Compliant: UPC ${cleanUpc} is active on [${channels}] and is safe to expand to ${platform} ${marketplace}.`,
      reusableMatches,
    };
  }

  return {
    isValid: true,
    statusLabel: 'Safe to Assign',
    conflictType: 'NONE',
    message: `Valid & Unique across ${platform} ${marketplace} catalog. Ready for direct Google Sheet write.`,
    reusableMatches: [],
  };
}

export function detectCatalogConflicts(
  listings: MarketplaceListing[]
): ActiveConflict[] {
  const conflicts: ActiveConflict[] = [];
  const byChannelUpc = new Map<string, MarketplaceListing[]>();

  for (const item of listings) {
    if (item.status === 'Blocked') continue;
    const cleanPlatform = (item.platform || 'Amazon').trim();
    const cleanMp = (item.marketplace || 'US').trim().toUpperCase();
    const cleanUpc = (item.upcCode || '').trim();
    if (!cleanUpc) continue;
    const key = `${cleanPlatform}_${cleanMp}_${cleanUpc}`;
    const group = byChannelUpc.get(key) || [];
    group.push(item);
    byChannelUpc.set(key, group);
  }

  for (const [key, group] of byChannelUpc.entries()) {
    if (group.length > 1) {
      for (let i = 0; i < group.length - 1; i++) {
        const first = group[i];
        const second = group[i + 1];
        conflicts.push({
          id: `conflict_${key}_${i}`,
          upcCode: first.upcCode,
          platform: first.platform,
          marketplace: first.marketplace,
          primaryListing: first,
          conflictingListing: second,
          reason: `Duplicate UPC ${first.upcCode} detected on ${first.platform} ${first.marketplace} (Row ${first.sheetRow} and Row ${second.sheetRow}).`,
        });
      }
    }
  }

  return conflicts;
}

// ============================================================================
// Pure Google Sheets + Local Memory State (Zero Cloud Firestore)
// ============================================================================

function loadPersistedSheetConfig(): SheetConfig {
  const disconnectedBase: SheetConfig = {
    id: 'primary_master_sheet',
    workspaceId: WORKSPACE_ID,
    spreadsheetId: '',
    sheetUrl: '',
    sheetTitle: 'No Google Sheet Connected',
    ownerEmail: INITIAL_SUPER_ADMIN_EMAIL,
    status: 'Disconnected',
    lastPolledAt: 'Never',
    blockDuplicatesRealtime: true,
    autoGenerateWalmartSku: true,
    lockClaimedPoolRows: true,
    updatedByUid: 'admin',
  };

  const initialDefaultConfig: SheetConfig = {
    ...disconnectedBase,
    spreadsheetId: DEFAULT_INITIAL_SPREADSHEET_ID,
    sheetUrl: DEFAULT_INITIAL_SHEET_URL,
    sheetTitle: 'Connected Google Sheet',
    status: 'Connected & Syncing (Live)',
  };

  try {
    const raw = window.localStorage.getItem(SHEET_CONFIG_STORAGE_KEY);
    const savedPlainId = window.localStorage.getItem(CONNECTED_SHEET_ID_STORAGE_KEY);

    if (!raw && savedPlainId === null) {
      // localStorage is empty: pre-fill initial default Sheet ID so the app is ready out of the box,
      // while Admins can switch to any other Google Sheet URL/ID at any time.
      window.localStorage.setItem(
        SHEET_CONFIG_STORAGE_KEY,
        JSON.stringify(initialDefaultConfig)
      );
      window.localStorage.setItem(
        CONNECTED_SHEET_ID_STORAGE_KEY,
        DEFAULT_INITIAL_SPREADSHEET_ID
      );
      return initialDefaultConfig;
    }

    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SheetConfig>;
      if (parsed.spreadsheetId === '1h9_kxM82xQ_AmazonWalmartCatalog') {
        window.localStorage.setItem(
          SHEET_CONFIG_STORAGE_KEY,
          JSON.stringify(initialDefaultConfig)
        );
        window.localStorage.setItem(
          CONNECTED_SHEET_ID_STORAGE_KEY,
          DEFAULT_INITIAL_SPREADSHEET_ID
        );
        return initialDefaultConfig;
      }
      const resolvedId = (parsed.spreadsheetId ?? savedPlainId ?? '').trim();
      return {
        ...disconnectedBase,
        ...parsed,
        spreadsheetId: resolvedId,
        sheetUrl:
          parsed.sheetUrl ||
          (resolvedId ? `https://docs.google.com/spreadsheets/d/${resolvedId}/edit` : ''),
      };
    }

    const cleanSavedId = (savedPlainId || '').trim();
    if (cleanSavedId) {
      return {
        ...disconnectedBase,
        spreadsheetId: cleanSavedId,
        sheetUrl: `https://docs.google.com/spreadsheets/d/${cleanSavedId}/edit`,
        sheetTitle: 'Connected Google Sheet',
        status: 'Connected & Syncing (Live)',
      };
    }

    return disconnectedBase;
  } catch {
    return initialDefaultConfig;
  }
}

function persistSheetConfigLocally(config: SheetConfig) {
  try {
    window.localStorage.setItem(SHEET_CONFIG_STORAGE_KEY, JSON.stringify(config));
    window.localStorage.setItem(
      CONNECTED_SHEET_ID_STORAGE_KEY,
      (config.spreadsheetId || '').trim()
    );
  } catch {
    // Ignore storage error
  }
}

function pushSheetMetaToServerCache(config: SheetConfig) {
  fetch('/api/sheets/cache-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sheetMeta: config }),
  }).catch(() => {});
}

export async function hydrateSheetConfigFromServerCache(): Promise<SheetConfig | null> {
  try {
    const res = await fetch('/api/sheets/cache-sync', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as { sheetMeta?: Partial<SheetConfig> | null };
    if (
      data.sheetMeta &&
      data.sheetMeta.spreadsheetId &&
      data.sheetMeta.spreadsheetId !== '1h9_kxM82xQ_AmazonWalmartCatalog'
    ) {
      localSheetConfig = {
        ...localSheetConfig,
        ...data.sheetMeta,
      };
      persistSheetConfigLocally(localSheetConfig);
      notifyLocalStore();
      return localSheetConfig;
    }
    return null;
  } catch {
    return null;
  }
}

export const INITIAL_SHEET_CONFIG: SheetConfig = loadPersistedSheetConfig();
export const INITIAL_POOL_ITEMS: UpcPoolItem[] = [];
export const INITIAL_LISTINGS: MarketplaceListing[] = [];

const DEFAULT_SUPER_ADMIN_PERMISSION: UserPermission = {
  id: emailToDocId(INITIAL_SUPER_ADMIN_EMAIL),
  workspaceId: WORKSPACE_ID,
  googleEmail: INITIAL_SUPER_ADMIN_EMAIL,
  fullName: 'Super Admin',
  avatarUrl: '',
  role: 'Admin',
  status: 'Active',
  addedBy: INITIAL_SUPER_ADMIN_EMAIL,
  addedByUid: 'admin',
  dateAdded: new Date().toISOString().split('T')[0],
};

function buildEnvDefaultPermissions(): UserPermission[] {
  const today = new Date().toISOString().split('T')[0];
  const byEmail = new Map<string, UserPermission>();
  for (const email of ALLOWED_ADMIN_EMAILS) {
    byEmail.set(email, {
      id: emailToDocId(email),
      workspaceId: WORKSPACE_ID,
      googleEmail: email,
      fullName: email === INITIAL_SUPER_ADMIN_EMAIL ? 'Super Admin' : email.split('@')[0],
      avatarUrl: '',
      role: 'Admin',
      status: 'Active',
      addedBy: INITIAL_SUPER_ADMIN_EMAIL,
      addedByUid: 'env_config',
      dateAdded: today,
    });
  }
  for (const email of ALLOWED_MEMBER_EMAILS) {
    if (!byEmail.has(email)) {
      byEmail.set(email, {
        id: emailToDocId(email),
        workspaceId: WORKSPACE_ID,
        googleEmail: email,
        fullName: email.split('@')[0],
        avatarUrl: '',
        role: 'Catalog Member',
        status: 'Active',
        addedBy: INITIAL_SUPER_ADMIN_EMAIL,
        addedByUid: 'env_config',
        dateAdded: today,
      });
    }
  }
  return Array.from(byEmail.values());
}

function loadPersistedPermissions(): UserPermission[] {
  const envDefaults = buildEnvDefaultPermissions();
  try {
    const raw = window.localStorage.getItem(PERMISSIONS_STORAGE_KEY);
    if (!raw) return envDefaults.length > 0 ? envDefaults : [DEFAULT_SUPER_ADMIN_PERMISSION];
    const parsed = JSON.parse(raw) as UserPermission[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return envDefaults.length > 0 ? envDefaults : [DEFAULT_SUPER_ADMIN_PERMISSION];
    }
    const merged = [...parsed];
    for (const def of envDefaults) {
      if (!merged.some((p) => p.googleEmail?.toLowerCase() === def.googleEmail.toLowerCase())) {
        merged.unshift(def);
      }
    }
    return merged;
  } catch {
    return envDefaults.length > 0 ? envDefaults : [DEFAULT_SUPER_ADMIN_PERMISSION];
  }
}

function persistPermissionsLocally(perms: UserPermission[]) {
  try {
    window.localStorage.setItem(PERMISSIONS_STORAGE_KEY, JSON.stringify(perms));
  } catch {
    // Ignore storage error
  }
}

export const INITIAL_TEAM_PERMISSIONS: UserPermission[] = loadPersistedPermissions();
export const INITIAL_AUDIT_LOGS: AuditLogEntry[] = [];

// Local reactive in-memory store (fed directly from Google Sheets API)
let localSheetConfig: SheetConfig = { ...INITIAL_SHEET_CONFIG };
let localPoolItems: UpcPoolItem[] = [];
let localListings: MarketplaceListing[] = [];
let localPermissions: UserPermission[] = [...INITIAL_TEAM_PERMISSIONS];
let localAuditLogs: AuditLogEntry[] = [];
const revokedOrRemovedEmails = new Set<string>();

let cachedOrderSpreadsheetId = '';
let cachedOrderMap: Record<string, number> = {};

function loadPersistedPoolOrderMap(spreadsheetId: string): Record<string, number> {
  if (!spreadsheetId) return {};
  if (cachedOrderSpreadsheetId === spreadsheetId) {
    return cachedOrderMap;
  }
  try {
    const raw = window.localStorage.getItem(POOL_ORDER_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as {
      spreadsheetId?: string;
      orderMap?: Record<string, number>;
    };
    if (parsed.spreadsheetId === spreadsheetId && parsed.orderMap) {
      cachedOrderSpreadsheetId = spreadsheetId;
      cachedOrderMap = parsed.orderMap;
      return cachedOrderMap;
    }
    return {};
  } catch {
    return {};
  }
}

function persistPoolOrderLocally(spreadsheetId: string, items: UpcPoolItem[]) {
  if (!spreadsheetId) return;
  const orderMap: Record<string, number> = {};
  items.forEach((item, idx) => {
    orderMap[item.upcCode] = item.sheetRow ?? idx + 1;
  });
  cachedOrderSpreadsheetId = spreadsheetId;
  cachedOrderMap = orderMap;
  try {
    window.localStorage.setItem(
      POOL_ORDER_STORAGE_KEY,
      JSON.stringify({ spreadsheetId, orderMap })
    );
  } catch {
    // Ignore localStorage quota exceeded when storing 10,000+ rows; in-memory cache remains active
  }
}

type LocalStateListener = () => void;
const localListeners = new Set<LocalStateListener>();

export function subscribeLocalStore(listener: LocalStateListener): () => void {
  localListeners.add(listener);
  return () => {
    localListeners.delete(listener);
  };
}

function notifyLocalStore() {
  localListeners.forEach((fn) => fn());
}

export function sortPoolItemsBySheetRow(items: UpcPoolItem[]): UpcPoolItem[] {
  const persistedOrder = loadPersistedPoolOrderMap(localSheetConfig.spreadsheetId);
  const liveRowMap = new Map<string, number>();
  localPoolItems.forEach((p, idx) => {
    liveRowMap.set(p.upcCode, p.sheetRow ?? idx + 1);
  });

  return [...items].sort((a, b) => {
    const rowA =
      liveRowMap.get(a.upcCode) ??
      a.sheetRow ??
      persistedOrder[a.upcCode] ??
      Number.MAX_SAFE_INTEGER;
    const rowB =
      liveRowMap.get(b.upcCode) ??
      b.sheetRow ??
      persistedOrder[b.upcCode] ??
      Number.MAX_SAFE_INTEGER;
    if (rowA !== rowB) return rowA - rowB;
    return 0;
  });
}

export function getLocalStoreSnapshot() {
  return {
    sheetConfig: localSheetConfig,
    poolItems: sortPoolItemsBySheetRow(localPoolItems),
    listings: localListings,
    teamPermissions: localPermissions,
    auditLogs: localAuditLogs,
  };
}

export interface LiveSyncOutcome {
  changed: boolean;
  poolCount: number;
  listingsCount: number;
  conflictsCount: number;
}

/**
 * Pure Read-Only Hydration:
 * Applies rows fetched from Google Sheets directly into local React/browser memory.
 * Never writes to Firestore and never mutates the Google Sheet.
 */
export async function applyLivePulledSheetData(
  pullResult: LiveSheetPullResult
): Promise<LiveSyncOutcome> {
  const assignedLookupSet = pullResult.accessible
    ? buildBarcodeLookupSet(pullResult.listings.map((l) => l.upcCode))
    : new Set<string>();

  const cleanPoolItemsPreview = pullResult.accessible
    ? pullResult.poolItems.filter(
        (p) =>
          p.status !== 'Assigned' &&
          !isBarcodeInLookupSet(p.upcCode, assignedLookupSet)
      )
    : [];

  const hasChanged =
    cleanPoolItemsPreview.length !== localPoolItems.length ||
    pullResult.listings.length !== localListings.length ||
    cleanPoolItemsPreview[0]?.upcCode !== localPoolItems[0]?.upcCode ||
    cleanPoolItemsPreview[cleanPoolItemsPreview.length - 1]?.upcCode !==
      localPoolItems[localPoolItems.length - 1]?.upcCode ||
    pullResult.listings[0]?.upcCode !== localListings[0]?.upcCode ||
    pullResult.listings[pullResult.listings.length - 1]?.upcCode !==
      localListings[localListings.length - 1]?.upcCode;

  const nowIso = new Date().toISOString();

  localSheetConfig = {
    ...localSheetConfig,
    spreadsheetId: pullResult.spreadsheetId,
    sheetUrl: pullResult.spreadsheetUrl,
    sheetTitle: pullResult.title,
    status: pullResult.accessible ? 'Connected & Syncing (Live)' : 'Disconnected',
    lastPolledAt: nowIso,
  };
  persistSheetConfigLocally(localSheetConfig);
  if (pullResult.accessible) {
    pushSheetMetaToServerCache(localSheetConfig);
  }

  if (pullResult.accessible) {
    localPoolItems = cleanPoolItemsPreview;
    persistPoolOrderLocally(pullResult.spreadsheetId, cleanPoolItemsPreview);
    localListings = pullResult.listings;
    if (pullResult.permissions.length > 0) {
      const mergedPerms = pullResult.permissions
        .filter((sp) => !revokedOrRemovedEmails.has(sp.googleEmail.toLowerCase()))
        .map((sp) => {
          const existing = localPermissions.find(
            (lp) => lp.googleEmail.toLowerCase() === sp.googleEmail.toLowerCase()
          );
          if (existing && existing.status === 'Revoked') {
            return { ...sp, status: 'Revoked' as const };
          }
          return sp;
        });
      // Always keep env-configured admins in the permissions directory
      for (const def of buildEnvDefaultPermissions()) {
        if (!mergedPerms.some((p) => p.googleEmail.toLowerCase() === def.googleEmail.toLowerCase())) {
          mergedPerms.unshift(def);
        }
      }
      localPermissions = mergedPerms;
      persistPermissionsLocally(localPermissions);
    }
    if (pullResult.auditLogs.length > 0) {
      localAuditLogs = pullResult.auditLogs;
    }
  }

  notifyLocalStore();

  return {
    changed: hasChanged,
    poolCount: cleanPoolItemsPreview.length,
    listingsCount: pullResult.listings.length,
    conflictsCount: detectCatalogConflicts(pullResult.listings).length,
  };
}

export async function clearAllCatalogData(): Promise<void> {
  localPoolItems = [];
  localListings = [];
  localAuditLogs = [];
  cachedOrderSpreadsheetId = '';
  cachedOrderMap = {};
  localSheetConfig = {
    ...localSheetConfig,
    spreadsheetId: '',
    sheetUrl: '',
    sheetTitle: 'No Google Sheet Connected',
    status: 'Disconnected',
    lastPolledAt: 'Never',
  };
  // Persist the explicit disconnected state so reloading does not force the initial default back
  persistSheetConfigLocally(localSheetConfig);
  pushSheetMetaToServerCache(localSheetConfig);
  try {
    window.localStorage.removeItem(POOL_ORDER_STORAGE_KEY);
  } catch {
    // Ignore
  }
  notifyLocalStore();
}

// ============================================================================
// Frontend / Env / Firebase Auth Custom Claims + Sheet RBAC (Zero Firestore)
// ============================================================================

type BootstrapResult = {
  authorized: boolean;
  permission: UserPermission | null;
  denialReason?: string;
};

const inFlightBootstrapByUid = new Map<string, Promise<BootstrapResult>>();

export async function authorizeAndBootstrapUser(
  user: User
): Promise<BootstrapResult> {
  const existingPromise = inFlightBootstrapByUid.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = runAuthorizeAndBootstrapUser(user).finally(() => {
    inFlightBootstrapByUid.delete(user.uid);
  });

  inFlightBootstrapByUid.set(user.uid, promise);
  return promise;
}

async function runAuthorizeAndBootstrapUser(
  user: User
): Promise<BootstrapResult> {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    return {
      authorized: false,
      permission: null,
      denialReason:
        'Access Denied: Your Google account has not been authorized by an Administrator.',
    };
  }

  // 1. Master Admin Bypass: immediately recognize Master Admins (e.g. lahirurkapruka@gmail.com)
  // even when no Google Sheet is connected yet so they can always access Sheet Settings.
  let claimRole: UserRole | null = null;
  try {
    const tokenResult = await user.getIdTokenResult();
    const claims = tokenResult.claims || {};
    if (claims.admin === true || claims.role === 'Admin') {
      claimRole = 'Admin';
    } else if (claims.role === 'Catalog Member' || claims.member === true) {
      claimRole = 'Catalog Member';
    }
  } catch {
    // Custom claims unavailable; continue with Master Admin bypass & sheet permissions
  }

  const isMasterAdmin = ALLOWED_ADMIN_EMAILS.has(email) || claimRole === 'Admin';
  if (isMasterAdmin) {
    const adminPerm: UserPermission = {
      id: emailToDocId(email),
      workspaceId: WORKSPACE_ID,
      googleEmail: email,
      fullName: (user.displayName || email.split('@')[0] || 'Admin').slice(0, 100),
      avatarUrl: (user.photoURL || '').slice(0, 500),
      role: 'Admin',
      status: 'Active',
      addedBy: INITIAL_SUPER_ADMIN_EMAIL,
      addedByUid: user.uid,
      dateAdded: new Date().toISOString().split('T')[0],
    };
    localPermissions = [
      adminPerm,
      ...localPermissions.filter((p) => p.googleEmail.toLowerCase() !== email),
    ];
    persistPermissionsLocally(localPermissions);
    notifyLocalStore();
    return { authorized: true, permission: adminPerm };
  }

  // 2. For Team Members, resolve the currently connected Google Sheet (localStorage / server cache)
  if (!localSheetConfig.spreadsheetId) {
    await hydrateSheetConfigFromServerCache();
  }
  const activeSheetId = (localSheetConfig.spreadsheetId || '').trim();

  // 3. Check the Users_Permissions tab of the currently connected Google Sheet directly (Google_Email, Role, Status = Active)
  let checkedLiveSheet = false;
  let liveSheetPermissions: UserPermission[] = [];
  if (
    activeSheetId &&
    activeSheetId !== '1h9_kxM82xQ_AmazonWalmartCatalog'
  ) {
    try {
      const sheetPermRes = await fetchUsersPermissionsFromGoogleSheet(activeSheetId);
      if (sheetPermRes.accessible) {
        checkedLiveSheet = true;
        liveSheetPermissions = sheetPermRes.permissions;
        const merged = [...sheetPermRes.permissions];
        for (const def of buildEnvDefaultPermissions()) {
          if (!merged.some((p) => p.googleEmail.toLowerCase() === def.googleEmail.toLowerCase())) {
            merged.unshift(def);
          }
        }
        localPermissions = merged;
        persistPermissionsLocally(localPermissions);
        notifyLocalStore();
      }
    } catch {
      // Ignore network/permission issues during sheet permissions lookup
    }
  }

  // 4. Authorize against the live Users_Permissions tab (or cached permissions if offline)
  const permissionsToCheck = checkedLiveSheet ? liveSheetPermissions : localPermissions;
  const existingPerm = permissionsToCheck.find(
    (p) => p.googleEmail.toLowerCase() === email
  );
  if (existingPerm) {
    if (existingPerm.status !== 'Active') {
      return {
        authorized: false,
        permission: existingPerm,
        denialReason:
          'Access Denied: Your Google account status is not Active in the Users_Permissions tab.',
      };
    }
    const hydratedPerm: UserPermission = {
      ...existingPerm,
      fullName: user.displayName || existingPerm.fullName,
      avatarUrl: user.photoURL || existingPerm.avatarUrl,
    };
    return { authorized: true, permission: hydratedPerm };
  }

  // 5. Fallback: check frontend env-var Catalog Member allowlist or Firebase Auth custom claim
  if (ALLOWED_MEMBER_EMAILS.has(email) || claimRole === 'Catalog Member') {
    const memberPerm: UserPermission = {
      id: emailToDocId(email),
      workspaceId: WORKSPACE_ID,
      googleEmail: email,
      fullName: (user.displayName || email.split('@')[0]).slice(0, 100),
      avatarUrl: (user.photoURL || '').slice(0, 500),
      role: 'Catalog Member',
      status: 'Active',
      addedBy: INITIAL_SUPER_ADMIN_EMAIL,
      addedByUid: user.uid,
      dateAdded: new Date().toISOString().split('T')[0],
    };
    localPermissions = [
      ...localPermissions.filter((p) => p.googleEmail.toLowerCase() !== email),
      memberPerm,
    ];
    persistPermissionsLocally(localPermissions);
    notifyLocalStore();
    return { authorized: true, permission: memberPerm };
  }

  return {
    authorized: false,
    permission: null,
    denialReason:
      'Access Denied: Your Google account has not been authorized by an Administrator.',
  };
}

export async function recordAuditLog(
  actionType: string,
  upcCode: string,
  details: string,
  result: 'SUCCESS' | 'BLOCKED' | 'VERIFIED'
): Promise<AuditLogEntry> {
  const user = auth.currentUser;
  const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

  const localEntry: AuditLogEntry = {
    id: logId,
    workspaceId: WORKSPACE_ID,
    timestamp: nowStr,
    actionType: actionType.slice(0, 100),
    userUid: user?.uid || 'admin',
    userEmail: (user?.email || INITIAL_SUPER_ADMIN_EMAIL).toLowerCase().slice(0, 254),
    upcCode: (upcCode || 'N/A').slice(0, 32),
    details: details.slice(0, 500),
    result,
  };
  localAuditLogs = [localEntry, ...localAuditLogs];
  notifyLocalStore();
  return localEntry;
}

export async function saveSheetConfiguration(
  configUpdate: Partial<
    Pick<
      SheetConfig,
      | 'spreadsheetId'
      | 'sheetUrl'
      | 'sheetTitle'
      | 'ownerEmail'
      | 'status'
      | 'blockDuplicatesRealtime'
      | 'autoGenerateWalmartSku'
      | 'lockClaimedPoolRows'
    >
  >,
  currentConfig: SheetConfig
): Promise<void> {
  const updatedConfig: SheetConfig = {
    ...currentConfig,
    spreadsheetId: (configUpdate.spreadsheetId ?? currentConfig.spreadsheetId).slice(0, 128),
    sheetUrl: (configUpdate.sheetUrl ?? currentConfig.sheetUrl).slice(0, 512),
    sheetTitle: (configUpdate.sheetTitle ?? currentConfig.sheetTitle).slice(0, 200),
    ownerEmail: (configUpdate.ownerEmail ?? currentConfig.ownerEmail).slice(0, 254),
    status: configUpdate.status ?? currentConfig.status,
    lastPolledAt: new Date().toISOString(),
    blockDuplicatesRealtime:
      configUpdate.blockDuplicatesRealtime ?? currentConfig.blockDuplicatesRealtime,
    autoGenerateWalmartSku:
      configUpdate.autoGenerateWalmartSku ?? currentConfig.autoGenerateWalmartSku,
    lockClaimedPoolRows:
      configUpdate.lockClaimedPoolRows ?? currentConfig.lockClaimedPoolRows,
  };

  localSheetConfig = updatedConfig;
  persistSheetConfigLocally(updatedConfig);
  pushSheetMetaToServerCache(updatedConfig);
  notifyLocalStore();
}

export async function allocateBarcodeAndCreateListing(params: {
  mode: 'POOL_NEXT' | 'EXPAND_EXISTING';
  upcCode: string;
  listingName: string;
  platform: PlatformType;
  marketplace: MarketplaceCode;
  itemId: string;
  sku: string;
  poolItem?: UpcPoolItem;
  nextSheetRow: number;
}): Promise<MarketplaceListing> {
  const user = auth.currentUser;
  const listingId = `lst_${params.platform.toLowerCase()}_${params.upcCode}_${params.marketplace.toLowerCase()}_${Date.now()}`;
  const dateAssigned = new Date().toISOString().split('T')[0];

  // Immediately update local in-memory pool so the claimed UPC leaves the available queue
  localPoolItems = localPoolItems.filter(
    (p) =>
      p.id !== params.poolItem?.id && !barcodesMatch(p.upcCode, params.upcCode)
  );

  const localCreated: MarketplaceListing = {
    id: listingId,
    workspaceId: WORKSPACE_ID,
    upcCode: params.upcCode.trim(),
    listingName: params.listingName.trim().slice(0, 300),
    platform: params.platform,
    marketplace: params.marketplace,
    itemId: params.itemId.trim().toUpperCase().slice(0, 64),
    sku: params.sku.trim().toUpperCase().slice(0, 100),
    assignedByUid: user?.uid || 'admin',
    assignedByEmail: (user?.email || INITIAL_SUPER_ADMIN_EMAIL).toLowerCase(),
    dateAssigned,
    status: 'Active',
    sheetRow: params.nextSheetRow,
  };
  localListings = [localCreated, ...localListings];
  notifyLocalStore();
  return localCreated;
}

export async function addBarcodeToPool(
  upcCode: string,
  batchNotes: string,
  batchId: string = 'Live Batch'
): Promise<UpcPoolItem> {
  const user = auth.currentUser;
  const cleanUpc = upcCode.trim();
  const docId = `upc_${cleanUpc}`;
  const dateAdded = new Date().toISOString().split('T')[0];

  const maxExistingRow = localPoolItems.reduce(
    (max, item) => Math.max(max, item.sheetRow ?? 1),
    1
  );
  const nextSheetRow = maxExistingRow + 1;

  const localItem: UpcPoolItem = {
    id: docId,
    workspaceId: WORKSPACE_ID,
    upcCode: cleanUpc,
    batchNotes: (batchNotes.trim() || 'GS1 Verified Pool Addition').slice(0, 300),
    dateAdded,
    status: 'Available',
    batchId: batchId.slice(0, 64),
    claimedByUid: user?.uid || 'admin',
    sheetRow: nextSheetRow,
  };
  localPoolItems = [...localPoolItems, localItem];
  notifyLocalStore();
  return localItem;
}

export async function deleteBarcodeFromPool(poolItemIdOrUpc: string): Promise<void> {
  localPoolItems = localPoolItems.filter(
    (p) =>
      p.id !== poolItemIdOrUpc &&
      p.upcCode !== poolItemIdOrUpc &&
      !barcodesMatch(p.upcCode, poolItemIdOrUpc)
  );
  notifyLocalStore();
}

export async function grantUserAccess(
  googleEmail: string,
  fullName: string,
  role: UserRole
): Promise<UserPermission> {
  const user = auth.currentUser;
  const cleanEmail = googleEmail.trim().toLowerCase();
  const docId = emailToDocId(cleanEmail);
  const dateAdded = new Date().toISOString().split('T')[0];

  revokedOrRemovedEmails.delete(cleanEmail);

  const localPerm: UserPermission = {
    id: docId,
    workspaceId: WORKSPACE_ID,
    googleEmail: cleanEmail.slice(0, 254),
    fullName: (fullName.trim() || cleanEmail.split('@')[0]).slice(0, 120),
    avatarUrl: '',
    role,
    status: 'Active',
    addedBy: (user?.email || INITIAL_SUPER_ADMIN_EMAIL).toLowerCase(),
    addedByUid: user?.uid || 'admin',
    dateAdded,
  };
  localPermissions = [
    localPerm,
    ...localPermissions.filter((p) => p.id !== docId && p.googleEmail.toLowerCase() !== cleanEmail),
  ];
  persistPermissionsLocally(localPermissions);
  notifyLocalStore();
  return localPerm;
}

export async function updateUserRoleOrStatus(
  permission: UserPermission,
  updates: { role?: UserRole; status?: UserAccessStatus }
): Promise<void> {
  const nextRole = updates.role ?? permission.role;
  const nextStatus = updates.status ?? permission.status;

  if (nextStatus === 'Revoked') {
    revokedOrRemovedEmails.add(permission.googleEmail.trim().toLowerCase());
  } else if (nextStatus === 'Active') {
    revokedOrRemovedEmails.delete(permission.googleEmail.trim().toLowerCase());
  }

  localPermissions = localPermissions.map((p) =>
    p.id === permission.id ||
    p.googleEmail.toLowerCase() === permission.googleEmail.toLowerCase()
      ? {
          ...p,
          role: nextRole,
          status: nextStatus,
        }
      : p
  );
  persistPermissionsLocally(localPermissions);
  notifyLocalStore();
}

export async function removeUserPermission(permissionIdOrEmail: string): Promise<void> {
  const target = localPermissions.find(
    (p) =>
      p.id === permissionIdOrEmail ||
      p.googleEmail.toLowerCase() === permissionIdOrEmail.toLowerCase()
  );
  const targetEmail = target
    ? target.googleEmail.trim().toLowerCase()
    : permissionIdOrEmail.trim().toLowerCase();

  if (targetEmail) {
    revokedOrRemovedEmails.add(targetEmail);
  }

  localPermissions = localPermissions.filter(
    (p) => p.id !== permissionIdOrEmail && p.googleEmail.toLowerCase() !== targetEmail
  );
  persistPermissionsLocally(localPermissions);
  notifyLocalStore();
}

export async function resolveConflictListing(
  conflictingListing: MarketplaceListing,
  resolutionAction: 'BLOCK_DUPLICATE' | 'REASSIGN_MARKETPLACE',
  newMarketplace?: MarketplaceCode
): Promise<void> {
  let updatedListing: MarketplaceListing = conflictingListing;

  localListings = localListings.map((l) => {
    if (l.id !== conflictingListing.id) return l;
    if (resolutionAction === 'BLOCK_DUPLICATE') {
      updatedListing = { ...l, status: 'Blocked' };
      return updatedListing;
    }
    if (resolutionAction === 'REASSIGN_MARKETPLACE' && newMarketplace) {
      updatedListing = {
        ...l,
        marketplace: newMarketplace,
        sku:
          l.platform === 'Walmart'
            ? generateStandardSku(l.platform, l.listingName, newMarketplace)
            : '-',
        status: 'Active',
      };
      return updatedListing;
    }
    return l;
  });
  notifyLocalStore();

  const activeSheetId = localSheetConfig.spreadsheetId;
  if (activeSheetId) {
    try {
      // Safe Write: update ONLY that specific row in place via values.update (zero row deletion / zero data loss)
      if (resolutionAction === 'REASSIGN_MARKETPLACE' && newMarketplace) {
        await updateListingRowInSheet(activeSheetId, updatedListing);
      } else if (resolutionAction === 'BLOCK_DUPLICATE') {
        await updateListingRowInSheet(activeSheetId, {
          ...updatedListing,
          listingName: updatedListing.listingName.startsWith('[QUARANTINED]')
            ? updatedListing.listingName
            : `[QUARANTINED] ${updatedListing.listingName}`,
        });
      }
      const freshPull = await pullFullCatalogFromGoogleSheet(activeSheetId);
      if (freshPull.accessible) {
        await applyLivePulledSheetData(freshPull);
      }
    } catch (err) {
      console.warn('Failed to sync conflict resolution to Google Sheet:', err);
    }
  }
}

export async function updateListingDetails(
  listing: MarketplaceListing,
  updates: {
    listingName: string;
    itemId: string;
    sku: string;
    marketplace: MarketplaceCode;
    status: 'Active' | 'Blocked' | 'Flagged';
  }
): Promise<SheetWriteResult> {
  const updatedListing: MarketplaceListing = {
    ...listing,
    listingName: updates.listingName.trim().slice(0, 300),
    marketplace: updates.marketplace,
    itemId: updates.itemId.trim().toUpperCase().slice(0, 64),
    sku: updates.sku.trim().toUpperCase().slice(0, 100),
    status: updates.status,
  };

  localListings = localListings.map((l) =>
    l.id === listing.id ? updatedListing : l
  );
  notifyLocalStore();

  let sheetRes: SheetWriteResult = { success: true };
  const activeSheetId = localSheetConfig.spreadsheetId;
  if (activeSheetId) {
    try {
      // Safe targeted values.update on ONLY that specific row
      sheetRes = await updateListingRowInSheet(activeSheetId, updatedListing);
    } catch (err) {
      sheetRes = {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to update Google Sheet row',
      };
    }
  }

  return sheetRes;
}

export async function clearFlaggedStatusIfResolved(
  primaryListing: MarketplaceListing
): Promise<void> {
  localListings = localListings.map((l) =>
    l.id === primaryListing.id ? { ...l, status: 'Active' } : l
  );
  notifyLocalStore();
}

export async function fetchAllTeamPermissions(): Promise<UserPermission[]> {
  if (localSheetConfig.spreadsheetId) {
    try {
      const pull = await fetchUsersPermissionsFromGoogleSheet(
        localSheetConfig.spreadsheetId
      );
      if (pull.accessible && pull.permissions.length > 0) {
        const merged = pull.permissions.filter(
          (sp) => !revokedOrRemovedEmails.has(sp.googleEmail.toLowerCase())
        );
        for (const def of buildEnvDefaultPermissions()) {
          if (!merged.some((p) => p.googleEmail.toLowerCase() === def.googleEmail.toLowerCase())) {
            merged.unshift(def);
          }
        }
        localPermissions = merged;
        persistPermissionsLocally(localPermissions);
        notifyLocalStore();
      }
    } catch {
      // Fall back to locally cached permissions
    }
  }
  return localPermissions;
}
