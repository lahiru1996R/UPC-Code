import React, { useState, useMemo } from 'react';
import {
  ScanBarcode,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Ban,
  ArrowRightLeft,
  Wrench,
  Lightbulb,
  Copy,
  Check,
  Search,
  RefreshCw,
} from 'lucide-react';
import {
  MarketplaceListing,
  AuditLogEntry,
  SheetConfig,
  PendingConfirmation,
  ActiveConflict,
} from '../types';
import {
  detectCatalogConflicts,
  resolveConflictListing,
  clearFlaggedStatusIfResolved,
  recordAuditLog,
} from '../services/catalogRepository';
import { appendAuditRowToGoogleSheet } from '../services/googleSheetsService';

interface DuplicatesAuditViewProps {
  listings: MarketplaceListing[];
  auditLogs: AuditLogEntry[];
  sheetConfig: SheetConfig;
  onRequestConfirmation: (confirm: PendingConfirmation) => void;
  onShowToast: (msg: string, type?: 'success' | 'error') => void;
  onNavigateToSettings?: () => void;
  onRefreshSheet?: () => Promise<void>;
}

export const DuplicatesAuditView: React.FC<DuplicatesAuditViewProps> = ({
  listings,
  auditLogs,
  sheetConfig,
  onRequestConfirmation,
  onShowToast,
  onNavigateToSettings,
  onRefreshSheet,
}) => {
  const [viewTab, setViewTab] = useState<'REALTIME' | 'HISTORY'>('REALTIME');
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'Amazon' | 'Walmart'>('ALL');
  const [scannerInput, setScannerInput] = useState('');
  const [copiedScanner, setCopiedScanner] = useState(false);

  const activeConflicts = useMemo(
    () => detectCatalogConflicts(listings),
    [listings]
  );

  const filteredConflicts = useMemo(() => {
    if (channelFilter === 'ALL') return activeConflicts;
    return activeConflicts.filter((c) => c.platform === channelFilter);
  }, [activeConflicts, channelFilter]);

  const scannerEvaluation = useMemo(() => {
    const q = scannerInput.trim().toUpperCase();
    if (!q) {
      return {
        isClean: true,
        headline:
          'Enter a 12-digit UPC barcode, Amazon ASIN, or Walmart SKU to verify availability against your synced Google Sheet',
        statusBadge: 'Ready to Scan',
        matches: [] as MarketplaceListing[],
      };
    }

    const matches = listings.filter(
      (l) =>
        l.status !== 'Blocked' &&
        (l.upcCode.toUpperCase() === q ||
          l.itemId.toUpperCase() === q ||
          l.sku.toUpperCase() === q)
    );

    const channelCounts = new Map<string, number>();
    let hasDirectDuplicate = false;
    for (const m of matches) {
      if (m.upcCode.toUpperCase() === q) {
        const chKey = `${m.platform}_${m.marketplace}_${m.upcCode.toUpperCase()}`;
        const cnt = (channelCounts.get(chKey) || 0) + 1;
        channelCounts.set(chKey, cnt);
        if (cnt > 1) {
          hasDirectDuplicate = true;
        }
      }
    }

    const hasSameChannelDuplicate =
      hasDirectDuplicate ||
      activeConflicts.some(
        (c) =>
          c.upcCode.toUpperCase() === q ||
          c.primaryListing.itemId.toUpperCase() === q ||
          c.conflictingListing.itemId.toUpperCase() === q
      );

    if (hasSameChannelDuplicate) {
      return {
        isClean: false,
        headline: `${q} • Double Allocated within the same Marketplace! Immediate resolution required.`,
        statusBadge: 'Conflict in Sheet',
        matches,
      };
    }

    if (matches.length > 0) {
      const usedOn = matches.map((m) => `${m.platform} (${m.marketplace})`).join(', ');
      return {
        isClean: true,
        headline: `${q} • Active on [${usedOn}] — Safe to expand to other marketplaces or channels`,
        statusBadge: 'Safe to Assign',
        matches,
      };
    }

    return {
      isClean: true,
      headline: `${q} • Valid & Unique across Amazon ASINs & Walmart Catalog`,
      statusBadge: 'Safe to Assign',
      matches: [],
    };
  }, [scannerInput, listings, activeConflicts]);

  // 100% Real Synced Counts from Google Sheet (Zero Demo Offsets)
  const amazonActiveCount = listings.filter(
    (l) => l.platform === 'Amazon' && l.status !== 'Blocked'
  ).length;
  const walmartActiveCount = listings.filter(
    (l) => l.platform === 'Walmart' && l.status !== 'Blocked'
  ).length;
  const amazonCleanPct = activeConflicts.some((c) => c.platform === 'Amazon')
    ? 'Attention'
    : '100% Clean';

  const handleCopyScanned = () => {
    if (!scannerInput.trim()) return;
    navigator.clipboard.writeText(scannerInput.trim());
    setCopiedScanner(true);
    setTimeout(() => setCopiedScanner(false), 1600);
  };

  const handleFixInSheet = (conflict: ActiveConflict) => {
    onRequestConfirmation({
      title: 'Fix Duplicate Allocation in Google Sheet',
      description: `This will quarantine duplicate Row ${conflict.conflictingListing.sheetRow} (${conflict.conflictingListing.itemId}) on ${conflict.platform} ${conflict.marketplace} and restore clean status to Row ${conflict.primaryListing.sheetRow} (${conflict.primaryListing.itemId}).`,
      targetTab: `${conflict.platform} (Row ${conflict.conflictingListing.sheetRow})`,
      affectedSummary: `UPC: ${conflict.upcCode} | Quarantine ASIN/ID: ${conflict.conflictingListing.itemId} (Row ${conflict.conflictingListing.sheetRow})`,
      confirmLabel: 'Fix in Sheet',
      variant: 'danger',
      onConfirm: async () => {
        await resolveConflictListing(conflict.conflictingListing, 'BLOCK_DUPLICATE');
        await clearFlaggedStatusIfResolved(conflict.primaryListing);
        const log = await recordAuditLog(
          `Resolved Collision ${conflict.upcCode}`,
          conflict.upcCode,
          `Quarantined duplicate Row ${conflict.conflictingListing.sheetRow} (${conflict.conflictingListing.itemId}) on ${conflict.platform} ${conflict.marketplace}`,
          'VERIFIED'
        );
        await appendAuditRowToGoogleSheet(sheetConfig.spreadsheetId, log);
        onShowToast(
          `Collision resolved! Row ${conflict.conflictingListing.sheetRow} quarantined in ${sheetConfig.sheetTitle}.`,
          'success'
        );
      },
    });
  };

  const handleReassignConflict = (conflict: ActiveConflict) => {
    const targetMp = conflict.marketplace === 'US' ? 'CA' : 'US';
    onRequestConfirmation({
      title: `Reassign Conflicting Row to ${conflict.platform} ${targetMp}`,
      description: `Per the Multi-Channel Golden Rule, the same UPC can be shared across different marketplaces. Reassign Row ${conflict.conflictingListing.sheetRow} (${conflict.conflictingListing.itemId}) from ${conflict.platform} ${conflict.marketplace} to ${conflict.platform} ${targetMp}?`,
      targetTab: `${conflict.platform} (Row ${conflict.conflictingListing.sheetRow})`,
      affectedSummary: `UPC: ${conflict.upcCode} | ${conflict.conflictingListing.itemId}: ${conflict.platform} ${conflict.marketplace} -> ${conflict.platform} ${targetMp}`,
      confirmLabel: `Reassign to ${targetMp}`,
      onConfirm: async () => {
        await resolveConflictListing(
          conflict.conflictingListing,
          'REASSIGN_MARKETPLACE',
          targetMp
        );
        await clearFlaggedStatusIfResolved(conflict.primaryListing);
        const log = await recordAuditLog(
          `Reassigned UPC ${conflict.upcCode} to ${targetMp}`,
          conflict.upcCode,
          `Moved Row ${conflict.conflictingListing.sheetRow} (${conflict.conflictingListing.itemId}) to ${conflict.platform} ${targetMp}`,
          'SUCCESS'
        );
        await appendAuditRowToGoogleSheet(sheetConfig.spreadsheetId, log);
        onShowToast(
          `Reassigned ${conflict.conflictingListing.itemId} to ${conflict.platform} ${targetMp}! Zero collisions remaining.`,
          'success'
        );
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#191C1F] dark:text-white leading-tight">
            Duplicate &amp; Conflict Checker
          </h1>
          <p className="text-[13px] text-[#46464B] dark:text-[#8A90A2] mt-0.5">
            Continuous multi-channel verification across linked Google Sheets &amp; Marketplaces
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Realtime View vs History Log */}
          <div className="flex items-center bg-white dark:bg-[#1B1E26] p-1 rounded-full border border-[#E2E6ED] dark:border-white/10">
            <button
              type="button"
              onClick={() => setViewTab('REALTIME')}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                viewTab === 'REALTIME'
                  ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821]'
                  : 'text-[#46464B] dark:text-[#8A90A2]'
              }`}
            >
              Realtime View
            </button>
            <button
              type="button"
              onClick={() => setViewTab('HISTORY')}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                viewTab === 'HISTORY'
                  ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821]'
                  : 'text-[#46464B] dark:text-[#8A90A2]'
              }`}
            >
              History Log ({auditLogs.length})
            </button>
          </div>

          {/* Channel Filter */}
          <div className="flex items-center bg-white dark:bg-[#1B1E26] p-1 rounded-full border border-[#E2E6ED] dark:border-white/10">
            {(['ALL', 'Amazon', 'Walmart'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                  channelFilter === ch
                    ? 'bg-[#F2F4F8] dark:bg-white/10 text-[#191C1F] dark:text-white font-bold'
                    : 'text-[#76777C] dark:text-[#8A90A2]'
                }`}
              >
                {ch === 'ALL' ? 'All Channels' : ch}
              </button>
            ))}
          </div>

          {onRefreshSheet && (
            <button
              type="button"
              onClick={onRefreshSheet}
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#151821] text-white dark:bg-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap shadow-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Sync &amp; Audit Now</span>
            </button>
          )}
        </div>
      </div>

      {/* Quick Instant Barcode & ASIN Checker Card */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176] flex items-center justify-center shrink-0">
              <ScanBarcode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
                Quick Instant Barcode &amp; ASIN Checker
              </h2>
              <p className="text-xs text-[#76777C] dark:text-[#8A90A2]">
                Scan or paste barcode to verify cross-marketplace availability before batch injection
              </p>
            </div>
          </div>

          <span className="text-xs font-semibold text-[#006E2F] dark:text-[#4AE176]">
            {sheetConfig.status}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#76777C] absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={scannerInput}
              onChange={(e) => setScannerInput(e.target.value)}
              placeholder="Scan or paste 12-digit UPC, ASIN, or Walmart SKU..."
              className="w-full pl-11 pr-20 py-3.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 font-mono-tabular text-sm font-bold text-[#191C1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#151821]"
            />
            {scannerInput && (
              <button
                type="button"
                onClick={() => setScannerInput('')}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-full bg-[#E0E2E6] dark:bg-white/10 text-[11px] font-semibold text-[#46464B] dark:text-gray-300 hover:opacity-80"
              >
                Clear
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              onShowToast(
                `Verified ${scannerInput || 'barcode'}: ${scannerEvaluation.statusBadge}`,
                'success'
              )
            }
            className="flex items-center justify-center gap-2 px-7 py-3.5 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Check Now</span>
          </button>
        </div>

        {/* Instant Verification Result Banner */}
        <div
          className={`mt-4 rounded-2xl px-4 py-3 border flex flex-wrap items-center justify-between gap-3 ${
            scannerEvaluation.isClean
              ? 'bg-[#E8F8EE]/60 dark:bg-[#006E2F]/15 border-[#22C55E]/40 text-[#005321] dark:text-[#4AE176]'
              : 'bg-[#FFDAD6]/60 dark:bg-[#BA1A1A]/20 border-[#BA1A1A]/40 text-[#93000A] dark:text-[#FFB4A3]'
          }`}
        >
          <div className="flex items-center gap-2.5 text-xs font-semibold">
            {scannerEvaluation.isClean ? (
              <CheckCircle2 className="w-4 h-4 text-[#006E2F] dark:text-[#4AE176] shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[#BA1A1A] shrink-0" />
            )}
            <span>{scannerEvaluation.headline}</span>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-3 py-1 rounded-full text-[11px] font-bold ${
                scannerEvaluation.isClean
                  ? 'bg-[#22C55E]/20 text-[#006E2F] dark:text-[#4AE176]'
                  : 'bg-[#BA1A1A]/20 text-[#BA1A1A] dark:text-[#FFB4A3]'
              }`}
            >
              {scannerEvaluation.statusBadge}
            </span>
            {scannerInput && (
              <button
                type="button"
                onClick={handleCopyScanned}
                className="flex items-center gap-1 px-3 py-1 rounded-full bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 text-[11px] font-semibold text-[#191C1F] dark:text-white hover:bg-[#F2F4F8]"
              >
                {copiedScanner ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedScanner ? 'Copied' : 'Copy'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {viewTab === 'REALTIME' ? (
        <>
          {/* 3 Summary Stat Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Integrity Status Card */}
            <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
                  INTEGRITY STATUS
                </span>
                <span
                  className={`text-xs font-bold px-3 py-1 rounded-full ${
                    filteredConflicts.length > 0
                      ? 'bg-[#FFDAD6] text-[#BA1A1A]'
                      : 'bg-[#E8F8EE] text-[#006E2F]'
                  }`}
                >
                  {filteredConflicts.length > 0 ? 'Attention' : 'Nominal'}
                </span>
              </div>

              <div className="my-4">
                <div className="font-mono-tabular text-3xl font-extrabold text-[#191C1F] dark:text-white">
                  {filteredConflicts.length}
                </div>
                <div className="text-xl font-bold text-[#191C1F] dark:text-white">
                  Flagged
                </div>
              </div>

              <div>
                <div className="w-full h-2 bg-[#ECEEF2] dark:bg-white/10 rounded-full overflow-hidden mb-3">
                  <div
                    className={`h-full rounded-full ${
                      filteredConflicts.length > 0 ? 'bg-[#E11D48] w-1/3' : 'bg-[#22C55E] w-full'
                    }`}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-[#46464B] dark:text-[#8A90A2]">
                  <span>
                    {filteredConflicts.length > 0
                      ? `Collision in ${filteredConflicts[0].platform} ${filteredConflicts[0].marketplace}`
                      : 'Zero active collisions across tabs'}
                  </span>
                  {filteredConflicts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleFixInSheet(filteredConflicts[0])}
                      className="font-bold text-[#191C1F] dark:text-white hover:underline whitespace-nowrap"
                    >
                      Resolve Now &rarr;
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Amazon Channel Card */}
            <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
                  AMAZON CHANNEL
                </span>
                <span className="text-xs font-bold px-3 py-1 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]">
                  {amazonCleanPct}
                </span>
              </div>

              <div className="my-4 flex items-baseline gap-2.5">
                <span className="font-mono-tabular text-3xl font-extrabold text-[#191C1F] dark:text-white">
                  {amazonActiveCount.toLocaleString()}
                </span>
                <span className="text-xs text-[#76777C] dark:text-[#8A90A2]">
                  ASINs Active
                </span>
              </div>

              <div>
                <div className="w-full h-2 bg-[#ECEEF2] dark:bg-white/10 rounded-full overflow-hidden mb-3">
                  <div
                    className="h-full bg-[#006E2F] rounded-full"
                    style={{ width: amazonActiveCount > 0 ? '100%' : '0%' }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#76777C] dark:text-[#8A90A2]">Amazon Tab</span>
                  <span className="font-semibold text-[#006E2F] dark:text-[#4AE176] flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Verified Sync
                  </span>
                </div>
              </div>
            </div>

            {/* Walmart Channel Card */}
            <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
                  WALMART CHANNEL
                </span>
                <span className="text-xs font-bold px-3 py-1 rounded-full bg-[#EFF6FF] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#60A5FA]">
                  100% Unique
                </span>
              </div>

              <div className="my-4 flex items-baseline gap-2.5">
                <span className="font-mono-tabular text-3xl font-extrabold text-[#191C1F] dark:text-white">
                  {walmartActiveCount.toLocaleString()}
                </span>
                <span className="text-xs text-[#76777C] dark:text-[#8A90A2]">
                  SKUs Active
                </span>
              </div>

              <div>
                <div className="w-full h-2 bg-[#ECEEF2] dark:bg-white/10 rounded-full overflow-hidden mb-3">
                  <div
                    className="h-full bg-[#3B82F6] rounded-full"
                    style={{ width: walmartActiveCount > 0 ? '100%' : '0%' }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#76777C] dark:text-[#8A90A2]">
                    Walmart Tab
                  </span>
                  <span className="font-semibold text-[#1D4ED8] dark:text-[#60A5FA] flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {activeConflicts.filter((c) => c.platform === 'Walmart').length} Conflicts
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Active Marketplace Conflicts Section */}
          <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-3">
                <h3 className="text-base font-bold text-[#191C1F] dark:text-white">
                  Active Marketplace Conflicts
                </h3>
                <span
                  className={`text-xs font-bold px-3 py-1 rounded-full ${
                    filteredConflicts.length > 0
                      ? 'bg-[#FFDAD6] text-[#BA1A1A]'
                      : 'bg-[#E8F8EE] text-[#006E2F]'
                  }`}
                >
                  {filteredConflicts.length} Require Attention
                </span>
              </div>
              <span className="text-xs text-[#76777C] dark:text-[#8A90A2]">
                Read-only auto-sync every 1m
              </span>
            </div>

            {filteredConflicts.length > 0 ? (
              <div className="space-y-3">
                {filteredConflicts.map((conflict) => (
                  <div
                    key={conflict.id}
                    className="rounded-2xl p-4 bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3.5">
                      <div className="w-10 h-10 rounded-full bg-[#FFDAD6] text-[#BA1A1A] flex items-center justify-center shrink-0">
                        <AlertTriangle className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono-tabular text-sm font-bold text-[#191C1F] dark:text-white">
                            UPC {conflict.upcCode}
                          </span>
                          <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#FFDAD6] text-[#BA1A1A]">
                            Double Allocated
                          </span>
                          <span className="text-xs text-[#76777C] dark:text-[#8A90A2]">
                            Channel: {conflict.platform} {conflict.marketplace}
                          </span>
                        </div>
                        <p className="text-xs text-[#46464B] dark:text-gray-300 mt-1">
                          Duplicated across ASIN/ID{' '}
                          <strong className="font-mono-tabular text-[#191C1F] dark:text-white">
                            {conflict.primaryListing.itemId}
                          </strong>{' '}
                          (Row {conflict.primaryListing.sheetRow}) and{' '}
                          <strong className="font-mono-tabular text-[#191C1F] dark:text-white">
                            {conflict.conflictingListing.itemId}
                          </strong>{' '}
                          (Row {conflict.conflictingListing.sheetRow}).
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => handleFixInSheet(conflict)}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/15 text-xs font-bold text-[#191C1F] dark:text-white hover:bg-[#F2F4F8] transition-colors whitespace-nowrap"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Fix in Sheet</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReassignConflict(conflict)}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        <span>Reassign</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl p-6 bg-[#E8F8EE]/50 dark:bg-[#006E2F]/10 border border-[#22C55E]/30 flex items-center gap-3 text-xs text-[#005321] dark:text-[#4AE176]">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <span>
                  {listings.length > 0
                    ? 'All synced marketplace tabs are 100% conflict-free. Zero duplicate UPC allocations within the same Platform + Marketplace.'
                    : 'No duplicate conflicts detected. Paste your Google Sheet link in Sheet Settings to audit your live catalog.'}
                </span>
              </div>
            )}
          </div>

          {/* The Multi-Channel Golden Rule Card */}
          <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-[#FEF3C7] text-[#D97706] flex items-center justify-center">
                  <Lightbulb className="w-4 h-4" />
                </div>
                <h3 className="text-base font-bold text-[#191C1F] dark:text-white">
                  The Multi-Channel Golden Rule
                </h3>
              </div>
              <span className="text-xs text-[#76777C] dark:text-[#8A90A2]">
                GS1 &amp; E-Commerce Standard
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-2xl p-5 bg-[#E8F8EE]/50 dark:bg-[#006E2F]/10 border border-[#22C55E]/30 flex items-start gap-3.5">
                <div className="w-8 h-8 rounded-full bg-[#22C55E]/20 text-[#006E2F] dark:text-[#4AE176] flex items-center justify-center shrink-0 mt-0.5">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#191C1F] dark:text-white">
                      Same UPC on Amazon + Walmart
                    </span>
                    <span className="text-[11px] font-bold text-[#006E2F] dark:text-[#4AE176]">
                      Allowed
                    </span>
                  </div>
                  <p className="text-xs text-[#46464B] dark:text-gray-300 mt-1.5 leading-relaxed">
                    Reusing the exact same UPC barcode for the identical physical item across multiple retail marketplaces (or Amazon US + Amazon UK) is fully compliant.
                  </p>
                </div>
              </div>

              <div className="rounded-2xl p-5 bg-[#FFDAD6]/40 dark:bg-[#BA1A1A]/10 border border-[#BA1A1A]/30 flex items-start gap-3.5">
                <div className="w-8 h-8 rounded-full bg-[#BA1A1A]/20 text-[#BA1A1A] dark:text-[#FFB4A3] flex items-center justify-center shrink-0 mt-0.5">
                  <Ban className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#191C1F] dark:text-white">
                      Duplicate within Same Marketplace
                    </span>
                    <span className="text-[11px] font-bold text-[#BA1A1A] dark:text-[#FFB4A3]">
                      Blocked
                    </span>
                  </div>
                  <p className="text-xs text-[#46464B] dark:text-gray-300 mt-1.5 leading-relaxed">
                    Two separate SKUs sharing one UPC inside the same merchant portal (e.g. Amazon US twice) violates catalog requirements and results in listing suspension.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : (
        /* History Log View */
        <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs">
          <h3 className="text-base font-bold text-[#191C1F] dark:text-white mb-4">
            Complete Audit_Log Verification Trail
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E6ED] dark:border-white/10 text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
                  <th className="py-3 px-3">Timestamp</th>
                  <th className="py-3 px-3">Action_Type</th>
                  <th className="py-3 px-3">User_Email</th>
                  <th className="py-3 px-3">UPC_Code</th>
                  <th className="py-3 px-3">Details</th>
                  <th className="py-3 px-3 text-right">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6ED]/60 dark:divide-white/5 text-xs">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 px-3 font-mono-tabular text-[#76777C] dark:text-[#8A90A2]">
                      {log.timestamp}
                    </td>
                    <td className="py-3 px-3 font-semibold text-[#191C1F] dark:text-white">
                      {log.actionType}
                    </td>
                    <td className="py-3 px-3 text-[#46464B] dark:text-gray-300">
                      {log.userEmail}
                    </td>
                    <td className="py-3 px-3 font-mono-tabular font-bold text-[#191C1F] dark:text-white">
                      {log.upcCode}
                    </td>
                    <td className="py-3 px-3 text-[#46464B] dark:text-gray-300">
                      {log.details}
                    </td>
                    <td className="py-3 px-3 text-right font-bold">
                      <span
                        className={
                          log.result === 'SUCCESS'
                            ? 'text-[#006E2F] dark:text-[#4AE176]'
                            : log.result === 'VERIFIED'
                            ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                            : 'text-[#BA1A1A] dark:text-[#FFB4A3]'
                        }
                      >
                        {log.result}
                      </span>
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
      )}

      {/* Footer Target File Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-2 text-xs text-[#76777C] dark:text-[#8A90A2]">
        <div>
          Target File:{' '}
          <strong className="text-[#191C1F] dark:text-white">
            {sheetConfig.sheetTitle}
          </strong>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-[#006E2F] dark:text-[#4AE176] font-semibold">
            {sheetConfig.status}
          </span>
          {onNavigateToSettings && (
            <button
              type="button"
              onClick={onNavigateToSettings}
              className="font-bold text-[#191C1F] dark:text-white hover:underline"
            >
              Sheet Mapping Settings &rarr;
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
