import React, { useState, useEffect } from 'react';
import {
  FileSpreadsheet,
  ExternalLink,
  Link2,
  Save,
  Lock,
  CheckCircle2,
  Shield,
  ShoppingCart,
  Store,
  Ban,
  RefreshCw,
  PlusCircle,
  Unplug,
  Search,
  AlertTriangle,
  KeyRound,
  Trash2,
} from 'lucide-react';
import {
  SheetConfig,
  UpcPoolItem,
  MarketplaceListing,
  UserPermission,
  AuditLogEntry,
  PendingConfirmation,
} from '../types';
import {
  extractSpreadsheetId,
  formatSheetIdSnippet,
  pullFullCatalogFromGoogleSheet,
  ensureCoreTabsAndHeaders,
  createMasterCatalogSpreadsheet,
  appendAuditRowToGoogleSheet,
} from '../services/googleSheetsService';
import {
  saveSheetConfiguration,
  recordAuditLog,
  applyLivePulledSheetData,
  clearAllCatalogData,
  detectCatalogConflicts,
} from '../services/catalogRepository';

interface SheetSettingsViewProps {
  sheetConfig: SheetConfig;
  poolItems: UpcPoolItem[];
  listings: MarketplaceListing[];
  permissions: UserPermission[];
  auditLogs: AuditLogEntry[];
  onRequestConfirmation: (confirm: PendingConfirmation) => void;
  onShowToast: (msg: string, type?: 'success' | 'error') => void;
  onTriggerGoogleLogin?: () => void;
  isGoogleAuthorized?: boolean;
}

export const SheetSettingsView: React.FC<SheetSettingsViewProps> = ({
  sheetConfig,
  poolItems,
  listings,
  permissions,
  auditLogs,
  onRequestConfirmation,
  onShowToast,
  onTriggerGoogleLogin,
  isGoogleAuthorized = false,
}) => {
  const [urlInput, setUrlInput] = useState(sheetConfig.sheetUrl || '');
  const [searchParam, setSearchParam] = useState('');
  const [showAllAuditModal, setShowAllAuditModal] = useState(false);
  const [activeTabHighlight, setActiveTabHighlight] = useState<string>('UPC_Pool');
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncErrorBanner, setSyncErrorBanner] = useState<{
    message: string;
    requiresOAuth: boolean;
  } | null>(null);

  useEffect(() => {
    if (sheetConfig.sheetUrl) {
      setUrlInput(sheetConfig.sheetUrl);
    }
  }, [sheetConfig.sheetUrl]);

  // 100% Real Counts from Connected Google Sheet (Zero Demo Offsets)
  const amazonCount = listings.filter((l) => l.platform === 'Amazon').length;
  const walmartCount = listings.filter((l) => l.platform === 'Walmart').length;
  const availablePoolCount = poolItems.filter((p) => p.status === 'Available').length;
  const assignedPoolCount = poolItems.filter((p) => p.status === 'Assigned').length;
  const totalAssigned = Math.max(assignedPoolCount, amazonCount + walmartCount);
  const totalPoolCapacity = totalAssigned + availablePoolCount;
  const assignedPct =
    totalPoolCapacity > 0 ? Math.round((totalAssigned / totalPoolCapacity) * 100) : 0;
  const conflictsCount = detectCatalogConflicts(listings).length;

  const isConnected =
    Boolean(sheetConfig.spreadsheetId) &&
    sheetConfig.status === 'Connected & Syncing (Live)';

  const executeLiveSyncFromInput = async (rawInput: string) => {
    const extractedId = extractSpreadsheetId(rawInput);
    if (!extractedId) {
      onShowToast('Please paste a valid Google Sheet URL or Spreadsheet ID.', 'error');
      return;
    }

    const fullUrl = rawInput.trim().startsWith('http')
      ? rawInput.trim()
      : `https://docs.google.com/spreadsheets/d/${extractedId}/edit`;

    setIsSyncing(true);
    setSyncErrorBanner(null);

    try {
      const pullResult = await pullFullCatalogFromGoogleSheet(extractedId);

      if (!pullResult.accessible) {
        setSyncErrorBanner({
          message:
            pullResult.errorMessage ||
            'Could not read this Google Sheet. Make sure link sharing is enabled or sign in with Google OAuth.',
          requiresOAuth: Boolean(pullResult.requiresOAuth),
        });
        onShowToast(
          pullResult.errorMessage || 'Google Sheet requires access permission.',
          'error'
        );
        return;
      }

      // Apply pulled rows directly into browser React memory (zero Firestore writes)
      await applyLivePulledSheetData(pullResult);

      await saveSheetConfiguration(
        {
          spreadsheetId: extractedId,
          sheetUrl: fullUrl,
          sheetTitle: pullResult.title || 'Connected_Google_Sheet.xlsx',
          status: 'Connected & Syncing (Live)',
        },
        sheetConfig
      );

      const totalRowsPulled =
        pullResult.poolItems.length +
        pullResult.listings.length +
        pullResult.permissions.length +
        pullResult.auditLogs.length;

      const log = await recordAuditLog(
        'Synced Live Google Sheet',
        'N/A',
        `Pulled ${pullResult.poolItems.length} UPC_Pool codes & ${pullResult.listings.length} listings from ${pullResult.title}`,
        'VERIFIED'
      );
      await appendAuditRowToGoogleSheet(extractedId, log);

      onShowToast(
        `Live Sync Complete: "${pullResult.title}" — ${pullResult.poolItems.length} pool UPCs, ${pullResult.listings.length} listings (${totalRowsPulled} total rows)`,
        'success'
      );
    } catch (err) {
      onShowToast(
        err instanceof Error ? err.message : 'Failed to sync Google Sheet',
        'error'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveAndKeepConnected = async () => {
    await executeLiveSyncFromInput(urlInput);
  };

  const handleInitializeCoreTabs = () => {
    const targetId = extractSpreadsheetId(urlInput || sheetConfig.spreadsheetId);
    if (!targetId) {
      onShowToast('Paste a Google Sheet URL first.', 'error');
      return;
    }

    onRequestConfirmation({
      title: 'Initialize 5 Core Tabs in Google Sheet',
      description:
        'This will create any missing tabs (UPC_Pool, Amazon, Walmart, Users_Permissions, Audit_Log) and write standardized column headers into row 1 of each tab.',
      targetTab: 'UPC_Pool, Amazon, Walmart, Users_Permissions, Audit_Log',
      affectedSummary: `Sheet ID: ${formatSheetIdSnippet(targetId)}`,
      confirmLabel: 'Initialize Tabs & Headers',
      onConfirm: async () => {
        await ensureCoreTabsAndHeaders(targetId);
        await executeLiveSyncFromInput(targetId);
        onShowToast('Initialized 5 core tabs and headers in Google Sheet!', 'success');
      },
    });
  };

  const handleCreateLiveGoogleSheet = () => {
    onRequestConfirmation({
      title: 'Create New Master Google Sheet in Your Drive',
      description:
        'This will create a brand-new Google Spreadsheet in your Google Drive pre-configured with all 5 core tabs (UPC_Pool, Amazon, Walmart, Users_Permissions, Audit_Log) and column headers.',
      targetTab: 'New Google Drive Spreadsheet (5 Tabs)',
      affectedSummary: `Title: UPC_FLOW_Master_Catalog_2026 | Tabs: UPC_Pool, Amazon, Walmart, Users_Permissions, Audit_Log`,
      confirmLabel: 'Create & Connect Sheet',
      onConfirm: async () => {
        try {
          const created = await createMasterCatalogSpreadsheet(
            'UPC_FLOW_Master_Catalog_2026',
            poolItems,
            listings,
            permissions,
            auditLogs
          );
          if (!created) {
            onShowToast(
              'Please click "Sign in with Google" at the top right so the app can create a new spreadsheet in your Google Drive.',
              'error'
            );
            return;
          }
          setUrlInput(created.spreadsheetUrl);
          await executeLiveSyncFromInput(created.spreadsheetUrl);
          onShowToast(
            `Created & connected live Google Sheet "${created.title}" in your Google Drive!`,
            'success'
          );
        } catch (err) {
          onShowToast(
            err instanceof Error ? err.message : 'Failed to create Google Sheet',
            'error'
          );
        }
      },
    });
  };

  const handleDisconnectSheet = () => {
    onRequestConfirmation({
      title: 'Disconnect Google Sheet & Clear Local Cache?',
      description:
        'This will disconnect the active Google Sheet and clear all synced catalog rows from the dashboard until you connect a sheet again.',
      targetTab: sheetConfig.sheetTitle,
      affectedSummary: `Current Sheet ID: ${sheetConfig.spreadsheetId || 'None'} -> Status: Disconnected`,
      confirmLabel: 'Disconnect & Clear',
      variant: 'danger',
      onConfirm: async () => {
        await clearAllCatalogData();
        setUrlInput('');
        setSyncErrorBanner(null);
        onShowToast('Google Sheet disconnected and local data cleared.', 'error');
      },
    });
  };

  const handleToggleConstraint = async (
    field:
      | 'blockDuplicatesRealtime'
      | 'autoGenerateWalmartSku'
      | 'lockClaimedPoolRows',
    nextVal: boolean,
    label: string
  ) => {
    await saveSheetConfiguration({ [field]: nextVal }, sheetConfig);
    await recordAuditLog(
      `Updated Constraint: ${label}`,
      'N/A',
      `Set '${label}' to ${nextVal ? 'ENABLED' : 'DISABLED'}`,
      'VERIFIED'
    );
    onShowToast(`${label}: ${nextVal ? 'Enabled' : 'Disabled'}`, 'success');
  };

  const filteredAudits = auditLogs.filter((a) => {
    if (!searchParam.trim()) return true;
    const q = searchParam.toLowerCase();
    return (
      a.actionType.toLowerCase().includes(q) ||
      a.details.toLowerCase().includes(q) ||
      a.upcCode.toLowerCase().includes(q)
    );
  });

  const formattedLastPolled = sheetConfig.lastPolledAt
    ? `Last synced ${new Date(sheetConfig.lastPolledAt).toLocaleTimeString()}`
    : 'Not synced yet';

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#191C1F] dark:text-white leading-tight">
            Sheet Settings
          </h1>
          <p className="text-[13px] text-[#46464B] dark:text-[#8A90A2] mt-0.5">
            Paste any Google Sheet link below to sync your live UPC_Pool, Amazon, and Walmart tabs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-[#76777C] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchParam}
              onChange={(e) => setSearchParam(e.target.value)}
              placeholder="Search audit events..."
              className="pl-9 pr-4 py-2 bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 rounded-full text-xs text-[#191C1F] dark:text-white placeholder-[#76777C] w-48 focus:outline-none"
            />
          </div>

          {isConnected && (
            <button
              type="button"
              disabled={isSyncing}
              onClick={() => executeLiveSyncFromInput(sheetConfig.sheetUrl || sheetConfig.spreadsheetId)}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 text-xs font-bold text-[#191C1F] dark:text-white hover:bg-[#F2F4F8] transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          )}

          {onTriggerGoogleLogin && (
            <button
              type="button"
              onClick={onTriggerGoogleLogin}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold transition-all whitespace-nowrap shadow-xs ${
                isGoogleAuthorized
                  ? 'bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176] border border-[#22C55E]/30 hover:bg-[#d5f3df]'
                  : 'bg-[#151821] text-white dark:bg-white dark:text-[#151821] hover:opacity-90'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {isGoogleAuthorized ? 'Google OAuth Connected' : 'Connect Google Firebase Auth'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCreateLiveGoogleSheet}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#006E2F] text-white text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Create New Sheet in Drive</span>
          </button>
        </div>
      </div>

      {/* Connected Sheet Master Card */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                isConnected
                  ? 'bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]'
                  : 'bg-[#F2F4F8] dark:bg-white/10 text-[#76777C]'
              }`}
            >
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-[#191C1F] dark:text-white">
                {isConnected ? sheetConfig.sheetTitle : 'No Google Sheet Connected'}
              </h2>

              <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs">
                <span
                  className={`font-bold px-3 py-0.5 rounded-full ${
                    isConnected
                      ? 'bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]'
                      : 'bg-[#FFDAD6] text-[#BA1A1A]'
                  }`}
                >
                  {sheetConfig.status}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#76777C] dark:text-[#8A90A2] mt-2">
                <span>Owner: {sheetConfig.ownerEmail}</span>
                <span aria-hidden="true">&middot;</span>
                <span className="font-mono-tabular">
                  Sheet ID:{' '}
                  {sheetConfig.spreadsheetId
                    ? formatSheetIdSnippet(sheetConfig.spreadsheetId)
                    : 'Not bound'}
                </span>
                <span aria-hidden="true">&middot;</span>
                <span className="text-[#006E2F] dark:text-[#4AE176] font-semibold">
                  {formattedLastPolled}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isConnected && sheetConfig.sheetUrl && (
              <>
                <button
                  type="button"
                  onClick={handleInitializeCoreTabs}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white text-xs font-bold hover:bg-[#E0E2E6] transition-colors whitespace-nowrap"
                >
                  <span>Initialize 5 Tabs</span>
                </button>

                <a
                  href={sheetConfig.sheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
                >
                  <span>Open Sheet in Google Drive</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>

                <button
                  type="button"
                  onClick={handleDisconnectSheet}
                  title="Disconnect / Clear Sheet"
                  className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-full bg-[#FFDAD6]/60 dark:bg-[#BA1A1A]/20 text-[#BA1A1A] dark:text-[#FFB4A3] text-xs font-semibold hover:bg-[#FFDAD6] transition-colors whitespace-nowrap"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Sheet URL Input & Live Sync Bar */}
        <div className="mt-5 p-2 bg-[#F2F4F8] dark:bg-[#151821] rounded-full border border-[#E2E6ED] dark:border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="flex items-center gap-2.5 pl-4 flex-1">
            <Link2 className="w-4 h-4 text-[#76777C] shrink-0" />
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleSaveAndKeepConnected();
                }
              }}
              placeholder="Paste your Google Sheet URL or ID (e.g. https://docs.google.com/spreadsheets/d/.../edit)"
              className="w-full bg-transparent text-xs font-mono-tabular text-[#191C1F] dark:text-white focus:outline-none py-2"
            />
          </div>
          <button
            type="button"
            disabled={isSyncing}
            onClick={handleSaveAndKeepConnected}
            className="flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap disabled:opacity-50"
          >
            {isSyncing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>{isSyncing ? 'Syncing Sheet...' : 'Save & Keep Connected'}</span>
          </button>
        </div>

        {/* Google Firebase Authentication Write Access Callout */}
        <div
          className={`mt-4 p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-4 ${
            isGoogleAuthorized
              ? 'bg-[#E8F8EE]/80 dark:bg-[#006E2F]/15 border-[#22C55E]/40 text-[#005321] dark:text-[#4AE176]'
              : 'bg-[#FFF8E6] dark:bg-[#FFAA2C]/15 border-[#FFAA2C]/30 text-[#92400E] dark:text-[#FFAA2C]'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                isGoogleAuthorized
                  ? 'bg-[#22C55E]/20 text-[#006E2F] dark:text-[#4AE176]'
                  : 'bg-[#FFAA2C]/20 text-[#B45309] dark:text-[#FFAA2C]'
              }`}
            >
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-bold">
                {isGoogleAuthorized
                  ? 'Google Firebase Authentication Connected'
                  : 'Connect Google Firebase Auth to Edit & Write Spreadsheet Rows'}
              </div>
              <p className="text-[11px] opacity-90 mt-0.5">
                {isGoogleAuthorized
                  ? 'OAuth token active: Granted permission to edit, update, and save product data directly into your Google Sheet.'
                  : 'Connect your Google account via Firebase Auth to enable direct editing and saving of product names, countries, and barcodes in your connected spreadsheet.'}
              </p>
            </div>
          </div>

          {onTriggerGoogleLogin && (
            <button
              type="button"
              onClick={onTriggerGoogleLogin}
              className="flex items-center gap-1.5 px-4.5 py-2 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap shadow-xs"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {isGoogleAuthorized
                  ? 'Re-Authorize Google Auth'
                  : 'Connect with Google (Firebase Auth)'}
              </span>
            </button>
          )}
        </div>

        {/* Access / Permission Troubleshooting Banner if Sheet is Restricted */}
        {syncErrorBanner && (
          <div className="mt-4 p-4 rounded-2xl bg-[#FFDAD6]/50 dark:bg-[#BA1A1A]/20 border border-[#BA1A1A]/30 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#BA1A1A] shrink-0 mt-0.5" />
              <div className="text-xs text-[#93000A] dark:text-[#FFB4A3]">
                <div className="font-bold">Google Sheet Access Required</div>
                <p className="mt-0.5">{syncErrorBanner.message}</p>
                <p className="mt-1 text-[11px] opacity-90">
                  Tip: Either click <strong>Authorize with Google</strong> to read/write private sheets via OAuth, OR in Google Sheets click <strong>Share &rarr; Anyone with the link (Viewer)</strong> for instant No-Login syncing.
                </p>
              </div>
            </div>

            {onTriggerGoogleLogin && (
              <button
                type="button"
                onClick={onTriggerGoogleLogin}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#151821] text-white text-xs font-bold hover:opacity-90 whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Authorize with Google</span>
              </button>
            )}
          </div>
        )}

        {/* Active Monitored Tabs Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E2E6ED] dark:border-white/10">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2] mr-1">
              ACTIVE MONITORED TABS:
            </span>

            {[
              {
                id: 'UPC_Pool',
                label: `UPC Pool (${poolItems.length})`,
                locked: true,
              },
              {
                id: 'Amazon',
                label: `Amazon Master Tab (${amazonCount})`,
                locked: false,
              },
              {
                id: 'Walmart',
                label: `Walmart Catalog Tab (${walmartCount})`,
                locked: false,
              },
              {
                id: 'Audit_Log',
                label: `Audit Trail (${auditLogs.length})`,
                locked: false,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTabHighlight(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                  activeTabHighlight === tab.id
                    ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821]'
                    : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#46464B] dark:text-gray-300 hover:bg-[#E6E8EC]'
                }`}
              >
                {tab.locked && <Lock className="w-3 h-3 text-[#FFAA2C]" />}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            {(poolItems.length > 0 || listings.length > 0) && (
              <button
                type="button"
                onClick={handleDisconnectSheet}
                className="flex items-center gap-1 text-[11px] font-semibold text-[#BA1A1A] hover:underline"
              >
                <Trash2 className="w-3 h-3" />
                <span>Reset Data</span>
              </button>
            )}
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#006E2F] dark:text-[#4AE176]">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{isConnected ? 'Read-Only Auto-Sync Active (1m · 10,000+ rows)' : 'Ready to Connect'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 4 Tab Metric Pods (100% Real Data from Synced Google Sheet) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* UPC Pool Allocation */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
              UPC POOL ALLOCATION
            </span>
            <span className="text-[11px] font-bold text-[#006E2F] dark:text-[#4AE176] bg-[#E8F8EE] dark:bg-[#006E2F]/20 px-2.5 py-0.5 rounded-full">
              {assignedPct}% Assigned
            </span>
          </div>

          <div className="my-3">
            <div className="flex items-baseline gap-1.5">
              <span className="font-mono-tabular text-[28px] font-extrabold text-[#191C1F] dark:text-white">
                {totalAssigned.toLocaleString()}
              </span>
              <span className="text-xs text-[#76777C]">
                / {totalPoolCapacity.toLocaleString()} total
              </span>
            </div>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-1">
              {availablePoolCount.toLocaleString()} unique barcodes left in reserve
            </p>
          </div>

          <div>
            <div className="w-full h-2 bg-[#ECEEF2] dark:bg-white/10 rounded-full overflow-hidden mb-2">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#FFAA2C] to-[#22C55E]"
                style={{ width: `${assignedPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[#76777C]">
              <span>0 codes</span>
              <span>Tab: UPC_Pool</span>
              <span>{totalPoolCapacity.toLocaleString()}</span>
            </div>
          </div>
        </div>

        {/* Amazon ASINs */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
              AMAZON LISTINGS
            </span>
            <div className="w-8 h-8 rounded-full bg-[#EFF6FF] dark:bg-white/5 flex items-center justify-center text-[#3B82F6]">
              <ShoppingCart className="w-4 h-4" />
            </div>
          </div>

          <div className="my-3">
            <div className="flex items-baseline gap-2">
              <span className="font-mono-tabular text-[28px] font-extrabold text-[#191C1F] dark:text-white">
                {amazonCount.toLocaleString()}
              </span>
              <span className="text-xs font-bold text-[#006E2F] dark:text-[#4AE176]">
                Live Rows
              </span>
            </div>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-1">
              Synced from Amazon tab
            </p>
          </div>

          <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E2E6ED] dark:border-white/5">
            <span className="font-semibold text-[#006E2F] dark:text-[#4AE176]">
              {isConnected ? 'Status: In Sync' : 'Status: Disconnected'}
            </span>
            <span className="font-mono-tabular text-[#76777C]">
              {amazonCount > 0 ? `Row 2 - ${amazonCount + 1}` : '0 Rows'}
            </span>
          </div>
        </div>

        {/* Walmart Products */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
              WALMART PRODUCTS
            </span>
            <div className="w-8 h-8 rounded-full bg-[#FEF3C7] dark:bg-white/5 flex items-center justify-center text-[#D97706]">
              <Store className="w-4 h-4" />
            </div>
          </div>

          <div className="my-3">
            <div className="flex items-baseline gap-2">
              <span className="font-mono-tabular text-[28px] font-extrabold text-[#191C1F] dark:text-white">
                {walmartCount.toLocaleString()}
              </span>
              <span className="text-xs font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
                WM Format
              </span>
            </div>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-1">
              Synced from Walmart tab
            </p>
          </div>

          <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E2E6ED] dark:border-white/5">
            <span className="font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">
              {isConnected ? 'Status: Connected' : 'Status: Disconnected'}
            </span>
            <span className="font-mono-tabular text-[#76777C]">
              {walmartCount > 0 ? `Row 2 - ${walmartCount + 1}` : '0 Rows'}
            </span>
          </div>
        </div>

        {/* Duplicate Guard */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
              DUPLICATE GUARD
            </span>
            <div className="w-8 h-8 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 flex items-center justify-center text-[#006E2F] dark:text-[#4AE176]">
              <Shield className="w-4 h-4" />
            </div>
          </div>

          <div className="my-3">
            <div className="flex items-baseline gap-2">
              <span className="font-mono-tabular text-[28px] font-extrabold text-[#191C1F] dark:text-white">
                {conflictsCount === 0 ? '100%' : `${conflictsCount} Flagged`}
              </span>
              <span className="text-xs font-bold text-[#006E2F] dark:text-[#4AE176]">
                Guarded
              </span>
            </div>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-1">
              Real-time constraint validation across tabs
            </p>
          </div>

          <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E2E6ED] dark:border-white/5">
            <span className="font-semibold text-[#191C1F] dark:text-white">
              Active Collisions
            </span>
            <span
              className={`font-semibold ${
                conflictsCount === 0
                  ? 'text-[#006E2F] dark:text-[#4AE176]'
                  : 'text-[#BA1A1A] dark:text-[#FFB4A3]'
              }`}
            >
              {conflictsCount} Conflicts
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Split: Automations & Safety (Left) + Audit Stream (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 6 cols: Real-time Constraints */}
        <div className="lg:col-span-6 bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between shadow-xs">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
              AUTOMATIONS &amp; SAFETY
            </div>
            <h3 className="text-lg font-bold text-[#191C1F] dark:text-white mt-0.5">
              Real-time Constraints
            </h3>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-1 mb-5">
              Enforce immediate data integrity across connected Google Sheet tabs.
            </p>

            <div className="space-y-3.5">
              {/* Toggle 1 */}
              <div className="p-4 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-bold text-[#191C1F] dark:text-white">
                    Block duplicate UPC &amp; ASIN in real-time
                  </div>
                  <p className="text-[11px] text-[#76777C] dark:text-[#8A90A2] mt-1">
                    Immediately rejects cell changes if a barcode was already distributed in the same Amazon or Walmart marketplace.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sheetConfig.blockDuplicatesRealtime}
                  onClick={() =>
                    handleToggleConstraint(
                      'blockDuplicatesRealtime',
                      !sheetConfig.blockDuplicatesRealtime,
                      'Block duplicate UPC & ASIN in real-time'
                    )
                  }
                  className={`w-12 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                    sheetConfig.blockDuplicatesRealtime
                      ? 'bg-[#151821] dark:bg-[#22C55E]'
                      : 'bg-[#C7C6CC] dark:bg-white/20'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      sheetConfig.blockDuplicatesRealtime ? 'translate-x-6' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Toggle 2 */}
              <div className="p-4 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-bold text-[#191C1F] dark:text-white">
                    Auto-generate Walmart SKU format
                  </div>
                  <p className="text-[11px] text-[#76777C] dark:text-[#8A90A2] mt-1">
                    Translates item title &amp; brand into standardized WMT-PREFIX-STYLE format upon row creation.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sheetConfig.autoGenerateWalmartSku}
                  onClick={() =>
                    handleToggleConstraint(
                      'autoGenerateWalmartSku',
                      !sheetConfig.autoGenerateWalmartSku,
                      'Auto-generate Walmart SKU format'
                    )
                  }
                  className={`w-12 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                    sheetConfig.autoGenerateWalmartSku
                      ? 'bg-[#151821] dark:bg-[#22C55E]'
                      : 'bg-[#C7C6CC] dark:bg-white/20'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      sheetConfig.autoGenerateWalmartSku ? 'translate-x-6' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Toggle 3 */}
              <div className="p-4 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-bold text-[#191C1F] dark:text-white">
                    Lock claimed pool rows automatically
                  </div>
                  <p className="text-[11px] text-[#76777C] dark:text-[#8A90A2] mt-1">
                    Protects claimed UPC_Pool rows against accidental edits by standard catalog members.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sheetConfig.lockClaimedPoolRows}
                  onClick={() =>
                    handleToggleConstraint(
                      'lockClaimedPoolRows',
                      !sheetConfig.lockClaimedPoolRows,
                      'Lock claimed pool rows automatically'
                    )
                  }
                  className={`w-12 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                    sheetConfig.lockClaimedPoolRows
                      ? 'bg-[#151821] dark:bg-[#22C55E]'
                      : 'bg-[#C7C6CC] dark:bg-white/20'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      sheetConfig.lockClaimedPoolRows ? 'translate-x-6' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-2xl p-4 bg-[#E8F8EE]/80 dark:bg-[#006E2F]/15 border border-[#22C55E]/30 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Shield className="w-5 h-5 text-[#006E2F] dark:text-[#4AE176]" />
              <div>
                <div className="text-xs font-bold text-[#191C1F] dark:text-white">
                  Google Sheets REST API v4 Sync Engine
                </div>
                <div className="text-[11px] text-[#006E2F] dark:text-[#4AE176]">
                  {isConnected
                    ? `Read-only auto-sync with ${sheetConfig.sheetTitle} every 1m (10,000+ rows supported)`
                    : 'Paste a Google Sheet URL above to begin live syncing'}
                </div>
              </div>
            </div>
            <span className="text-xs font-extrabold text-[#006E2F] dark:text-[#4AE176]">
              {isConnected ? 'LIVE' : 'STANDBY'}
            </span>
          </div>
        </div>

        {/* Right 6 cols: Audit Stream — Recent Sync Events */}
        <div className="lg:col-span-6 bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between shadow-xs">
          <div>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
                  AUDIT STREAM
                </div>
                <h3 className="text-lg font-bold text-[#191C1F] dark:text-white mt-0.5">
                  Recent Sync Events
                </h3>
              </div>
              <span className="text-xs font-bold text-[#006E2F] dark:text-[#4AE176] bg-[#E8F8EE] dark:bg-[#006E2F]/20 px-3 py-1 rounded-full">
                Live Feed ({auditLogs.length})
              </span>
            </div>

            <div className="mt-5 space-y-3">
              {filteredAudits.length > 0 ? (
                filteredAudits.slice(0, 4).map((event) => (
                  <div
                    key={event.id}
                    className="p-4 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                          event.result === 'SUCCESS'
                            ? 'bg-[#E8F8EE] text-[#006E2F]'
                            : event.result === 'VERIFIED'
                            ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'bg-[#FFDAD6] text-[#BA1A1A]'
                        }`}
                      >
                        {event.result === 'SUCCESS' ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : event.result === 'VERIFIED' ? (
                          <Lock className="w-4 h-4" />
                        ) : (
                          <Ban className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#191C1F] dark:text-white truncate">
                          {event.actionType}
                        </div>
                        <div className="text-[11px] text-[#76777C] dark:text-[#8A90A2] truncate mt-0.5">
                          {event.details}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        className={`text-[11px] font-extrabold ${
                          event.result === 'SUCCESS'
                            ? 'text-[#006E2F] dark:text-[#4AE176]'
                            : event.result === 'VERIFIED'
                            ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                            : 'text-[#BA1A1A] dark:text-[#FFB4A3]'
                        }`}
                      >
                        {event.result}
                      </div>
                      <div className="text-[10px] font-mono-tabular text-[#76777C] mt-0.5">
                        {event.timestamp.split(' ')[1] || event.timestamp}
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="p-8 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] text-center text-xs text-[#76777C] dark:text-[#8A90A2]">
                  No audit events yet. Paste a Google Sheet link above and click{' '}
                  <strong>Save &amp; Keep Connected</strong> to pull your live audit trail.
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowAllAuditModal(true)}
            className="mt-5 w-full py-3 rounded-full bg-[#F2F4F8] dark:bg-[#151821] hover:bg-[#E6E8EC] text-xs font-bold text-[#191C1F] dark:text-white transition-colors"
          >
            View Complete Audit Stream ({auditLogs.length} Records)
          </button>
        </div>
      </div>

      {/* Complete Audit Stream Modal */}
      {showAllAuditModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] max-w-3xl w-full p-6 border border-[#E2E6ED] dark:border-white/10 shadow-2xl max-h-[80vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-[#191C1F] dark:text-white">
                  Audit_Log Master Tab Stream
                </h3>
                <p className="text-xs text-[#76777C]">
                  Columns: Timestamp | Action_Type | User_Email | UPC_Code | Details | Result
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAllAuditModal(false)}
                className="px-4 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-white/10 text-xs font-bold text-[#191C1F] dark:text-white"
              >
                Close
              </button>
            </div>

            <div className="overflow-y-auto flex-1">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E2E6ED] dark:border-white/10 text-[11px] font-bold uppercase text-[#76777C]">
                    <th className="py-2.5 px-2">Timestamp</th>
                    <th className="py-2.5 px-2">Action_Type</th>
                    <th className="py-2.5 px-2">User_Email</th>
                    <th className="py-2.5 px-2">UPC_Code</th>
                    <th className="py-2.5 px-2">Details</th>
                    <th className="py-2.5 px-2 text-right">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6ED]/60 dark:divide-white/5">
                  {auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 px-2 font-mono-tabular text-[#76777C]">
                        {a.timestamp}
                      </td>
                      <td className="py-2.5 px-2 font-semibold text-[#191C1F] dark:text-white">
                        {a.actionType}
                      </td>
                      <td className="py-2.5 px-2 text-[#46464B] dark:text-gray-300">
                        {a.userEmail}
                      </td>
                      <td className="py-2.5 px-2 font-mono-tabular font-bold">
                        {a.upcCode}
                      </td>
                      <td className="py-2.5 px-2 text-[#46464B] dark:text-gray-300">
                        {a.details}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold">
                        {a.result}
                      </td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#76777C]">
                        No audit records synced yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
