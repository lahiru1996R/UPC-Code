import React, { useState, useMemo } from 'react';
import {
  Lock,
  Plus,
  Trash2,
  QrCode,
  GitCompare,
  SlidersHorizontal,
  ShieldAlert,
  CheckCircle2,
  FileSpreadsheet,
  ArrowRight,
  ExternalLink,
  BookOpen,
  Search,
  ShoppingCart,
  Store,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Globe,
  BarChart3,
  Layers,
  Building2,
  HelpCircle,
  ShieldCheck,
  RefreshCw,
  AlertCircle,
  Info,
  Users,
} from 'lucide-react';
import {
  UpcPoolItem,
  MarketplaceListing,
  SheetConfig,
  UserPermission,
  AuditLogEntry,
  NavSection,
  PendingConfirmation,
} from '../types';
import {
  addBarcodeToPool,
  deleteBarcodeFromPool,
  recordAuditLog,
  detectCatalogConflicts,
} from '../services/catalogRepository';
import {
  appendUpcPoolRowToGoogleSheet,
  appendAuditRowToGoogleSheet,
  deleteUpcRowFromPoolSheet,
} from '../services/googleSheetsService';

interface SummaryViewProps {
  poolItems: UpcPoolItem[];
  listings: MarketplaceListing[];
  sheetConfig: SheetConfig;
  auditLogs: AuditLogEntry[];
  isAdmin: boolean;
  onSelectSection: (section: NavSection) => void;
}

export const SummaryView: React.FC<SummaryViewProps> = ({
  poolItems,
  listings,
  sheetConfig,
  auditLogs,
  isAdmin,
  onSelectSection,
}) => {
  // 100% Real Synced Counts from Google Sheet
  const availableCount = poolItems.filter((p) => p.status === 'Available').length;
  const assignedPoolCount = poolItems.filter((p) => p.status === 'Assigned').length;
  const assignedCount = Math.max(assignedPoolCount, listings.length);
  const conflicts = detectCatalogConflicts(listings);

  // Channel Metrics
  const amazonListings = useMemo(() => listings.filter((l) => l.platform === 'Amazon'), [listings]);
  const walmartListings = useMemo(() => listings.filter((l) => l.platform === 'Walmart'), [listings]);

  // Unique UPC counts per channel
  const amazonUniqueUpcs = useMemo(
    () => new Set(amazonListings.map((l) => l.upcCode)).size,
    [amazonListings]
  );
  const walmartUniqueUpcs = useMemo(
    () => new Set(walmartListings.map((l) => l.upcCode)).size,
    [walmartListings]
  );

  // Country Breakdown computation
  const countryBreakdown = useMemo(() => {
    const map = new Map<string, { amazon: number; walmart: number; total: number }>();
    listings.forEach((l) => {
      const country = l.marketplace ? l.marketplace.trim().toUpperCase() : 'US';
      const existing = map.get(country) || { amazon: 0, walmart: 0, total: 0 };
      if (l.platform === 'Amazon') existing.amazon += 1;
      if (l.platform === 'Walmart') existing.walmart += 1;
      existing.total += 1;
      map.set(country, existing);
    });

    // Ensure default standard markets exist in map for clear display
    ['US', 'CA', 'UK', 'MX'].forEach((c) => {
      if (!map.has(c)) {
        map.set(c, { amazon: 0, walmart: 0, total: 0 });
      }
    });

    return Array.from(map.entries()).sort((a, b) => b[1].total - a[1].total);
  }, [listings]);

  // Group listings by UPC for Cross-Channel Reuse Matrix
  const sharedUpcMap = useMemo(() => {
    const map = new Map<string, MarketplaceListing[]>();
    listings.forEach((l) => {
      const arr = map.get(l.upcCode) || [];
      arr.push(l);
      map.set(l.upcCode, arr);
    });
    return map;
  }, [listings]);

  // Matrix Pagination state (10 per page)
  const [matrixPage, setMatrixPage] = useState(1);
  const matrixPageSize = 10;

  const matrixEntries = useMemo(() => Array.from(sharedUpcMap.entries()), [sharedUpcMap]);
  const totalMatrixPages = Math.max(1, Math.ceil(matrixEntries.length / matrixPageSize));
  const paginatedMatrixEntries = useMemo(() => {
    return matrixEntries.slice(
      (matrixPage - 1) * matrixPageSize,
      matrixPage * matrixPageSize
    );
  }, [matrixEntries, matrixPage]);

  // Country Flag helper
  const getCountryFlag = (code: string) => {
    switch (code.toUpperCase()) {
      case 'US':
        return '🇺🇸';
      case 'CA':
        return '🇨🇦';
      case 'UK':
      case 'GB':
        return '🇬🇧';
      case 'MX':
        return '🇲🇽';
      default:
        return '🌐';
    }
  };

  const getCountryFullName = (code: string) => {
    switch (code.toUpperCase()) {
      case 'US':
        return 'United States';
      case 'CA':
        return 'Canada';
      case 'UK':
      case 'GB':
        return 'United Kingdom';
      case 'MX':
        return 'Mexico';
      default:
        return code;
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#191C1F] dark:text-white leading-tight">
            Enterprise Catalog Summary
          </h1>
          <p className="text-[13px] text-[#46464B] dark:text-[#8A90A2] mt-0.5">
            Unified multi-channel command view for {sheetConfig.sheetTitle}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {isAdmin && (
            <button
              type="button"
              onClick={() => onSelectSection('settings')}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#006E2F] text-white text-xs font-bold hover:opacity-90 transition-opacity"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Connect / Sync Google Sheet</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelectSection('assign')}
            className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity"
          >
            <QrCode className="w-4 h-4" />
            <span>Assign Next UPC</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectSection('duplicates')}
            className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 text-xs font-bold text-[#191C1F] dark:text-white hover:bg-[#F2F4F8]"
          >
            <GitCompare className="w-4 h-4" />
            <span>Audit Collisions ({conflicts.length})</span>
          </button>
        </div>
      </div>

      {/* Top 4 Key Metric Pods */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Pod 1: Amazon UPCs */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#76777C] dark:text-[#8A90A2]">
                Amazon UPC Allocation
              </span>
              <div className="w-7 h-7 rounded-full bg-[#FEF3C7] dark:bg-[#FFAA2C]/20 text-[#B45309] dark:text-[#FFAA2C] flex items-center justify-center">
                <ShoppingCart className="w-4 h-4" />
              </div>
            </div>
            <div className="font-mono-tabular text-3xl font-extrabold text-[#191C1F] dark:text-white mt-2">
              {amazonListings.length}
            </div>
            <div className="text-xs text-[#B45309] dark:text-[#FFAA2C] font-semibold mt-1">
              {amazonUniqueUpcs} Unique Barcodes
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[#E2E6ED]/60 dark:border-white/5 flex items-center gap-1.5 flex-wrap text-[11px]">
            {['US', 'CA', 'UK'].map((cnt) => {
              const cData = countryBreakdown.find(([code]) => code === cnt);
              const count = cData ? cData[1].amazon : 0;
              return (
                <span
                  key={cnt}
                  className="px-2 py-0.5 rounded-md bg-[#FEF3C7]/60 dark:bg-[#FFAA2C]/10 text-[#B45309] dark:text-[#FFAA2C] font-mono-tabular font-bold"
                >
                  {getCountryFlag(cnt)} {cnt}: {count}
                </span>
              );
            })}
          </div>
        </div>

        {/* Pod 2: Walmart UPCs */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#76777C] dark:text-[#8A90A2]">
                Walmart UPC Allocation
              </span>
              <div className="w-7 h-7 rounded-full bg-[#EFF6FF] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center">
                <Store className="w-4 h-4" />
              </div>
            </div>
            <div className="font-mono-tabular text-3xl font-extrabold text-[#191C1F] dark:text-white mt-2">
              {walmartListings.length}
            </div>
            <div className="text-xs text-[#1D4ED8] dark:text-[#60A5FA] font-semibold mt-1">
              {walmartUniqueUpcs} Unique Barcodes
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[#E2E6ED]/60 dark:border-white/5 flex items-center gap-1.5 flex-wrap text-[11px]">
            {['US', 'CA', 'MX'].map((cnt) => {
              const cData = countryBreakdown.find(([code]) => code === cnt);
              const count = cData ? cData[1].walmart : 0;
              return (
                <span
                  key={cnt}
                  className="px-2 py-0.5 rounded-md bg-[#EFF6FF]/60 dark:bg-[#3B82F6]/10 text-[#1D4ED8] dark:text-[#60A5FA] font-mono-tabular font-bold"
                >
                  {getCountryFlag(cnt)} {cnt}: {count}
                </span>
              );
            })}
          </div>
        </div>

        {/* Pod 3: Total Master Catalog Assigned */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#76777C] dark:text-[#8A90A2]">
                Total Assigned Catalog
              </span>
              <div className="w-7 h-7 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176] flex items-center justify-center">
                <Layers className="w-4 h-4" />
              </div>
            </div>
            <div className="font-mono-tabular text-3xl font-extrabold text-[#191C1F] dark:text-white mt-2">
              {assignedCount.toLocaleString()}
            </div>
            <div className="text-xs text-[#006E2F] dark:text-[#4AE176] font-semibold mt-1">
              Multi-Channel Live Synced
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[#E2E6ED]/60 dark:border-white/5 flex items-center justify-between text-xs">
            <span className="text-[#76777C]">Collision Guard:</span>
            <span
              className={`font-bold ${
                conflicts.length > 0 ? 'text-[#BA1A1A]' : 'text-[#006E2F] dark:text-[#4AE176]'
              }`}
            >
              {conflicts.length > 0 ? `${conflicts.length} Flagged` : '100% Clean'}
            </span>
          </div>
        </div>

        {/* Pod 4: Available GS1 Reserve & Sheet Status */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#76777C] dark:text-[#8A90A2]">
                Available GS1 Reserve
              </span>
              <div className="w-7 h-7 rounded-full bg-[#F2F4F8] dark:bg-white/10 text-[#191C1F] dark:text-white flex items-center justify-center">
                <Lock className="w-4 h-4" />
              </div>
            </div>
            <div className="font-mono-tabular text-3xl font-extrabold text-[#191C1F] dark:text-white mt-2">
              {availableCount.toLocaleString()}
            </div>
            <div className="text-xs text-[#76777C] mt-1 truncate">
              Unassigned in locked UPC tab
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-[#E2E6ED]/60 dark:border-white/5 flex items-center justify-between text-xs">
            <span className="text-[#76777C] truncate max-w-[120px]">{sheetConfig.sheetTitle}</span>
            <span className="font-bold text-[#006E2F] dark:text-[#4AE176]">{sheetConfig.status}</span>
          </div>
        </div>
      </div>

      {/* Country-Wide UPC Allocation & Regional Distribution Summary Card */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#E0F2FE] dark:bg-[#0284C7]/20 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
                Country-Wide UPC Allocation Breakdown
              </h2>
              <p className="text-xs text-[#76777C] dark:text-[#8A90A2]">
                Distribution of assigned barcodes across international marketplace regions
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold text-[#76777C]">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#FFAA2C]"></span> Amazon
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6]"></span> Walmart
            </span>
          </div>
        </div>

        {/* Country Breakdown Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {countryBreakdown.map(([code, data]) => {
            const totalAssignedInCatalog = Math.max(1, listings.length);
            const percent = Math.round((data.total / totalAssignedInCatalog) * 100);

            return (
              <div
                key={code}
                className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED]/80 dark:border-white/5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xl">{getCountryFlag(code)}</span>
                    <div>
                      <span className="text-xs font-bold text-[#191C1F] dark:text-white block">
                        {getCountryFullName(code)} ({code})
                      </span>
                      <span className="text-[11px] text-[#76777C] font-mono-tabular">
                        {data.total} Total {data.total === 1 ? 'UPC' : 'UPCs'}
                      </span>
                    </div>
                  </div>
                  <span className="text-xs font-bold font-mono-tabular text-[#006E2F] dark:text-[#4AE176]">
                    {percent}%
                  </span>
                </div>

                {/* Visual Channel Progress Bar */}
                <div className="h-2 rounded-full bg-[#E2E6ED] dark:bg-white/10 overflow-hidden flex">
                  {data.amazon > 0 && (
                    <div
                      style={{
                        width: `${(data.amazon / (data.total || 1)) * 100}%`,
                      }}
                      className="bg-[#FFAA2C] h-full"
                      title={`Amazon: ${data.amazon}`}
                    />
                  )}
                  {data.walmart > 0 && (
                    <div
                      style={{
                        width: `${(data.walmart / (data.total || 1)) * 100}%`,
                      }}
                      className="bg-[#3B82F6] h-full"
                      title={`Walmart: ${data.walmart}`}
                    />
                  )}
                </div>

                {/* Sub breakdown badges */}
                <div className="flex items-center justify-between text-[11px] font-mono-tabular pt-1">
                  <span className="text-[#B45309] dark:text-[#FFAA2C] font-semibold flex items-center gap-1">
                    <ShoppingCart className="w-3 h-3" /> Amazon: {data.amazon}
                  </span>
                  <span className="text-[#1D4ED8] dark:text-[#60A5FA] font-semibold flex items-center gap-1">
                    <Store className="w-3 h-3" /> Walmart: {data.walmart}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Multi-Channel Reuse Matrix */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
                Cross-Channel Barcode Reuse Matrix
              </h2>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]">
                10 per page
              </span>
            </div>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-0.5">
              Live UPC mappings across Amazon (US, CA, UK) and Walmart (US, CA, MX)
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => onSelectSection('settings')}
              className="flex items-center gap-1.5 text-xs font-bold text-[#191C1F] dark:text-white hover:underline"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Manage Sheet Connection</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="overflow-x-auto rounded-2xl border border-[#E2E6ED]/80 dark:border-white/5">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F7F9FD] dark:bg-[#151821] border-b border-[#E2E6ED] dark:border-white/10 text-[11px] font-bold uppercase text-[#76777C]">
                <th className="py-2.5 px-3">UPC_Code</th>
                <th className="py-2.5 px-3">Product Title</th>
                <th className="py-2.5 px-3">Amazon Marketplaces</th>
                <th className="py-2.5 px-3">Walmart Marketplaces</th>
                <th className="py-2.5 px-3 text-right">Compliance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6ED]/60 dark:divide-white/5">
              {paginatedMatrixEntries.map(([upc, group], idx) => {
                const amzList = group.filter(
                  (g) => g.platform === 'Amazon' && g.status !== 'Blocked'
                );
                const wmtList = group.filter(
                  (g) => g.platform === 'Walmart' && g.status !== 'Blocked'
                );
                const hasCollision = conflicts.some((c) => c.upcCode === upc);

                return (
                  <tr key={`${upc}_${idx}`} className="hover:bg-[#F7F9FD] dark:hover:bg-white/5 transition-colors">
                    <td className="py-3 px-3 font-mono-tabular font-bold text-[#191C1F] dark:text-white">
                      {upc}
                    </td>
                    <td className="py-3 px-3 font-medium text-[#191C1F] dark:text-gray-200">
                      {group[0]?.listingName || '—'}
                    </td>
                    <td className="py-3 px-3 font-mono-tabular">
                      {amzList.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {amzList.map((a, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#FFAA2C]/20 text-[#B45309] dark:text-[#FFAA2C] font-bold text-[11px]"
                            >
                              {getCountryFlag(a.marketplace)} {a.marketplace} ({a.itemId})
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[#9CA3AF] italic">—</span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono-tabular">
                      {wmtList.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {wmtList.map((w, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded-md bg-[#EFF6FF] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#60A5FA] font-bold text-[11px]"
                            >
                              {getCountryFlag(w.marketplace)} {w.marketplace} ({w.itemId})
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[#9CA3AF] italic">—</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-bold">
                      <span
                        className={
                          hasCollision
                            ? 'text-[#BA1A1A] dark:text-[#FFB4A3]'
                            : 'text-[#006E2F] dark:text-[#4AE176]'
                        }
                      >
                        {hasCollision ? 'Collision Flagged' : 'GS1 Compliant'}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {paginatedMatrixEntries.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[#76777C]">
                    No catalog rows synced yet. Connect your Google Sheet in{' '}
                    <strong>Sheet Settings</strong> to populate this matrix live.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Matrix Pagination Footer (Max 10 per page) */}
        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-[#76777C] dark:text-[#8A90A2]">
          <span>
            Showing{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {matrixEntries.length > 0 ? (matrixPage - 1) * matrixPageSize + 1 : 0}
            </strong>{' '}
            to{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {Math.min(matrixPage * matrixPageSize, matrixEntries.length)}
            </strong>{' '}
            of{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {matrixEntries.length}
            </strong>{' '}
            UPC mappings
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={matrixPage <= 1}
              onClick={() => setMatrixPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white font-semibold disabled:opacity-30 hover:bg-[#E0E2E6] transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>

            <div className="flex items-center gap-1">
              {Array.from({ length: totalMatrixPages }, (_, i) => i + 1)
                .filter((p) => p === 1 || p === totalMatrixPages || Math.abs(p - matrixPage) <= 1)
                .map((p, idx, arr) => (
                  <React.Fragment key={p}>
                    {idx > 0 && arr[idx - 1] !== p - 1 && (
                      <span className="px-1 text-[#76777C]">&hellip;</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setMatrixPage(p)}
                      className={`w-7 h-7 rounded-full text-xs font-mono-tabular font-bold transition-all ${
                        matrixPage === p
                          ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821] shadow-xs'
                          : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#76777C] hover:text-[#191C1F]'
                      }`}
                    >
                      {p}
                    </button>
                  </React.Fragment>
                ))}
            </div>

            <button
              type="button"
              disabled={matrixPage >= totalMatrixPages}
              onClick={() => setMatrixPage((p) => Math.min(totalMatrixPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white font-semibold disabled:opacity-30 hover:bg-[#E0E2E6] transition-colors"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Latest Audit Events */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10">
        <h3 className="text-base font-bold text-[#191C1F] dark:text-white mb-3">
          Recent Sheet Audit Activity
        </h3>
        <div className="space-y-2.5">
          {auditLogs.length > 0 ? (
            auditLogs.slice(0, 3).map((a) => (
              <div
                key={a.id}
                className="p-3.5 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] flex items-center justify-between text-xs"
              >
                <div>
                  <span className="font-bold text-[#191C1F] dark:text-white">
                    {a.actionType}
                  </span>
                  <span className="mx-2 text-[#76777C]">&middot;</span>
                  <span className="text-[#46464B] dark:text-gray-300">{a.details}</span>
                </div>
                <span className="font-mono-tabular font-bold text-[#006E2F] dark:text-[#4AE176]">
                  {a.result}
                </span>
              </div>
            ))
          ) : (
            <div className="p-4 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] text-xs text-[#76777C] text-center">
              No audit events recorded yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface InventoryViewProps {
  poolItems: UpcPoolItem[];
  listings: MarketplaceListing[];
  sheetConfig: SheetConfig;
  userPermission: UserPermission;
  onRequestConfirmation: (confirm: PendingConfirmation) => void;
  onShowToast: (msg: string, type?: 'success' | 'error') => void;
  onTriggerGoogleLogin?: () => void;
  isGoogleAuthorized?: boolean;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  poolItems,
  listings,
  sheetConfig,
  userPermission,
  onRequestConfirmation,
  onShowToast,
  onTriggerGoogleLogin,
  isGoogleAuthorized = false,
}) => {
  const isAdmin = userPermission.role === 'Admin';
  const [newUpc, setNewUpc] = useState('');
  const [newBatchNotes, setNewBatchNotes] = useState('');

  // Div 1: UPC_Pool Controls & Pagination (10 per page)
  const [poolFilter, setPoolFilter] = useState<'ALL' | 'Available' | 'Assigned'>('ALL');
  const [poolSearch, setPoolSearch] = useState('');
  const [poolPage, setPoolPage] = useState(1);
  const poolPageSize = 10;

  // Div 2: Marketplace Catalog Controls & Pagination (10 per page)
  const [marketplaceFilter, setMarketplaceFilter] = useState<'ALL' | 'Amazon' | 'Walmart'>('ALL');
  const [marketplaceSearch, setMarketplaceSearch] = useState('');
  const [catalogPage, setCatalogPage] = useState(1);
  const catalogPageSize = 10;

  // Div 1 Filtered and Paginated
  const filteredPool = useMemo(() => {
    return poolItems.filter((p) => {
      if (poolFilter !== 'ALL' && p.status !== poolFilter) return false;
      if (poolSearch.trim()) {
        const q = poolSearch.toLowerCase();
        return (
          p.upcCode.toLowerCase().includes(q) ||
          p.batchNotes.toLowerCase().includes(q) ||
          p.dateAdded.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [poolItems, poolFilter, poolSearch]);

  const totalPoolPages = Math.max(1, Math.ceil(filteredPool.length / poolPageSize));
  const paginatedPool = filteredPool.slice(
    (poolPage - 1) * poolPageSize,
    poolPage * poolPageSize
  );

  // Div 2 Filtered and Paginated
  const amazonListingsCount = useMemo(
    () => listings.filter((l) => l.platform === 'Amazon').length,
    [listings]
  );
  const walmartListingsCount = useMemo(
    () => listings.filter((l) => l.platform === 'Walmart').length,
    [listings]
  );

  const filteredListings = useMemo(() => {
    return listings.filter((l) => {
      if (marketplaceFilter !== 'ALL' && l.platform !== marketplaceFilter) return false;
      if (marketplaceSearch.trim()) {
        const q = marketplaceSearch.toLowerCase();
        return (
          l.upcCode.toLowerCase().includes(q) ||
          l.listingName.toLowerCase().includes(q) ||
          l.itemId.toLowerCase().includes(q) ||
          l.sku.toLowerCase().includes(q) ||
          l.marketplace.toLowerCase().includes(q) ||
          l.assignedByEmail.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [listings, marketplaceFilter, marketplaceSearch]);

  const totalCatalogPages = Math.max(1, Math.ceil(filteredListings.length / catalogPageSize));
  const paginatedListings = filteredListings.slice(
    (catalogPage - 1) * catalogPageSize,
    catalogPage * catalogPageSize
  );

  const handleAddPoolBarcode = () => {
    const clean = newUpc.trim();
    if (!/^[0-9]{8,14}$/.test(clean)) {
      onShowToast('Please enter a valid 8-to-14 digit numeric GS1 UPC code.', 'error');
      return;
    }

    if (poolItems.some((p) => p.upcCode === clean)) {
      onShowToast(`UPC ${clean} already exists in the locked UPC_Pool.`, 'error');
      return;
    }

    const batchNotesToUse = newBatchNotes.trim() || 'Manual Admin Injection';

    onRequestConfirmation({
      title: 'Add Barcode to Locked UPC_Pool Tab',
      description: `Append unused barcode ${clean} to the protected 'UPC_Pool' tab in ${sheetConfig.sheetTitle}?`,
      targetTab: 'UPC_Pool (Protected / Locked)',
      affectedSummary: `UPC_Code: ${clean} | Notes: ${batchNotesToUse} | Status: Available`,
      confirmLabel: 'Add to UPC_Pool',
      onConfirm: async () => {
        const added = await addBarcodeToPool(clean, batchNotesToUse);
        const sheetRes = await appendUpcPoolRowToGoogleSheet(sheetConfig.spreadsheetId, added);
        const log = await recordAuditLog(
          `Added Pool Barcode ${clean}`,
          clean,
          sheetRes.success
            ? `Injected into locked 'UPC_Pool' tab by Admin`
            : `Added locally (${sheetRes.error || 'Awaiting Google Sheet Auth'})`,
          sheetRes.success ? 'SUCCESS' : 'BLOCKED'
        );
        await appendAuditRowToGoogleSheet(sheetConfig.spreadsheetId, log);
        setNewUpc('');
        setNewBatchNotes('');
        if (sheetRes.success) {
          onShowToast(`UPC ${clean} added and written to '${sheetRes.tabName}' in Google Sheet!`, 'success');
        } else if (sheetRes.requiresAuth) {
          onShowToast(
            `Barcode added in local catalog. Google account authorization required to append directly into your Google Sheet.`,
            'error'
          );
          if (onTriggerGoogleLogin) {
            onTriggerGoogleLogin();
          }
        } else {
          onShowToast(`Added locally, but Google Sheet write failed: ${sheetRes.error}`, 'error');
        }
      },
    });
  };

  const handlePurgeBarcode = (item: UpcPoolItem) => {
    if (item.status === 'Assigned') {
      onShowToast('Cannot purge an already assigned barcode from UPC_Pool.', 'error');
      return;
    }
    onRequestConfirmation({
      title: 'Purge Unused Barcode from Locked UPC_Pool',
      description: `Permanently remove unused barcode ${item.upcCode} from the 'UPC_Pool' tab in ${sheetConfig.sheetTitle}?`,
      targetTab: 'UPC_Pool (Protected / Locked)',
      affectedSummary: `Purge UPC_Code: ${item.upcCode} | Batch: ${item.batchNotes}`,
      confirmLabel: 'Purge Barcode',
      variant: 'danger',
      onConfirm: async () => {
        if (sheetConfig.spreadsheetId) {
          const sheetDelRes = await deleteUpcRowFromPoolSheet(
            sheetConfig.spreadsheetId,
            item.upcCode
          );
          if (sheetDelRes.requiresAuth) {
            onShowToast(
              `Google Sheets authorization required to purge ${item.upcCode} from your Google Sheet.`,
              'error'
            );
            if (onTriggerGoogleLogin) {
              onTriggerGoogleLogin();
            }
            return;
          }
          if (!sheetDelRes.success && !sheetDelRes.notFound) {
            onShowToast(
              `Could not delete ${item.upcCode} from Google Sheet: ${sheetDelRes.error || 'Permission or sheet error'}`,
              'error'
            );
            return;
          }

          await deleteBarcodeFromPool(item.upcCode);
          const log = await recordAuditLog(
            `Purged Pool Barcode ${item.upcCode}`,
            item.upcCode,
            sheetDelRes.success
              ? `Deleted unused barcode from Google Sheet '${sheetDelRes.tabName || 'UPC'}' tab & Inventory Registry`
              : `Removed unused barcode from Inventory Registry (not present in sheet)`,
            'VERIFIED'
          );
          await appendAuditRowToGoogleSheet(sheetConfig.spreadsheetId, log);
          onShowToast(
            sheetDelRes.success
              ? `Purged ${item.upcCode} from Google Sheet '${sheetDelRes.tabName || 'UPC'}' tab and Inventory Registry.`
              : `Purged unused barcode ${item.upcCode} from Inventory Registry.`,
            'success'
          );
        } else {
          await deleteBarcodeFromPool(item.upcCode);
          await recordAuditLog(
            `Purged Pool Barcode ${item.upcCode}`,
            item.upcCode,
            `Removed unused barcode from UPC_Pool`,
            'VERIFIED'
          );
          onShowToast(`Purged unused barcode ${item.upcCode}.`, 'success');
        }
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#191C1F] dark:text-white leading-tight">
            Inventory &amp; Barcode Registry
          </h1>
          <p className="text-[13px] text-[#46464B] dark:text-[#8A90A2] mt-0.5">
            {isAdmin
              ? 'Full Administrator access to the locked UPC_Pool and Marketplace Catalog tabs'
              : 'Catalog Member view of assigned Amazon and Walmart listings'}
          </p>
        </div>
      </div>

      {/* 1st Div: Locked UPC_Pool Section (Admin Full Access vs Catalog Member Restriction) */}
      {isAdmin ? (
        <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#FEF3C7] text-[#D97706] flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
                    Locked UPC_Pool Tab ({poolItems.length} Synced Codes)
                  </h2>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]">
                    10 per page
                  </span>
                </div>
                <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-0.5">
                  Protected GS1 reserve barcodes for allocation to Amazon &amp; Walmart
                </p>
              </div>
            </div>

            {/* Pool Search & Filter Buttons */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#76777C] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={poolSearch}
                  onChange={(e) => {
                    setPoolSearch(e.target.value);
                    setPoolPage(1);
                  }}
                  placeholder="Search pool UPCs..."
                  className="pl-9 pr-4 py-2 h-9 leading-normal rounded-full bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs text-[#191C1F] dark:text-white placeholder-[#76777C] w-52 focus:outline-none"
                />
              </div>

              <div className="flex items-center bg-[#F2F4F8] dark:bg-[#151821] p-1 rounded-full border border-[#E2E6ED] dark:border-white/5">
                {(['ALL', 'Available', 'Assigned'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setPoolFilter(st);
                      setPoolPage(1);
                    }}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                      poolFilter === st
                        ? 'bg-white dark:bg-[#1B1E26] text-[#191C1F] dark:text-white shadow-xs'
                        : 'text-[#76777C] hover:text-[#191C1F]'
                    }`}
                  >
                    {st === 'ALL'
                      ? `All (${poolItems.length})`
                      : `${st} (${poolItems.filter((p) => p.status === st).length})`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Google Sheets Write Authorization Notice */}
          {!isGoogleAuthorized && (
            <div className="p-3.5 rounded-2xl bg-[#FFF8E6] dark:bg-[#FFAA2C]/15 border border-[#FFAA2C]/30 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-4 h-4 text-[#B45309] dark:text-[#FFAA2C] shrink-0" />
                <div className="text-xs text-[#92400E] dark:text-[#FFAA2C]">
                  <strong>Google Sheets Write Authorization:</strong> Account authorization is required to save new barcodes directly into your connected Google Sheet.
                </div>
              </div>
              {onTriggerGoogleLogin && (
                <button
                  type="button"
                  onClick={onTriggerGoogleLogin}
                  className="px-3.5 py-1.5 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 whitespace-nowrap shadow-xs"
                >
                  Authorize Google Sheets
                </button>
              )}
            </div>
          )}

          {/* Add New Barcode to Pool Bar */}
          <div className="p-3 bg-[#F2F4F8] dark:bg-[#151821] rounded-2xl border border-[#E2E6ED] dark:border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <input
              type="text"
              value={newUpc}
              onChange={(e) => setNewUpc(e.target.value)}
              placeholder="Enter 12-digit GS1 UPC..."
              maxLength={14}
              className="px-4 py-2.5 h-10 leading-normal rounded-full bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 text-xs font-mono-tabular font-bold text-[#191C1F] dark:text-white sm:w-64 focus:outline-none"
            />
            <input
              type="text"
              value={newBatchNotes}
              onChange={(e) => setNewBatchNotes(e.target.value)}
              placeholder="Batch notes (optional, e.g. Batch #A45)..."
              className="px-4 py-2.5 h-10 leading-normal rounded-full bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 text-xs text-[#191C1F] dark:text-white flex-1 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAddPoolBarcode}
              className="flex items-center justify-center gap-1.5 px-5 py-2 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add to UPC_Pool</span>
            </button>
          </div>

          {/* Paginated Table: Max 10 rows per page */}
          <div className="overflow-x-auto rounded-2xl border border-[#E2E6ED]/80 dark:border-white/5">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F7F9FD] dark:bg-[#151821] border-b border-[#E2E6ED] dark:border-white/10 text-[11px] font-bold uppercase text-[#76777C]">
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">UPC_Code</th>
                  <th className="py-2.5 px-3">Batch_Notes</th>
                  <th className="py-2.5 px-3">Date_Added</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Admin Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6ED]/60 dark:divide-white/5">
                {paginatedPool.map((item, idx) => (
                  <tr
                    key={item.id}
                    className="hover:bg-[#F7F9FD] dark:hover:bg-white/5 transition-colors"
                  >
                    <td className="py-2.5 px-3 text-[#76777C] font-mono-tabular">
                      {(poolPage - 1) * poolPageSize + idx + 1}
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular font-bold text-[#191C1F] dark:text-white">
                      {item.upcCode}
                    </td>
                    <td className="py-2.5 px-3 text-[#46464B] dark:text-gray-300 max-w-[280px] truncate">
                      {item.batchNotes}
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular text-[#76777C]">
                      {item.dateAdded}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-flex items-center gap-1 font-bold px-2 py-0.5 rounded-full text-[11px] ${
                          item.status === 'Available'
                            ? 'bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]'
                            : 'bg-[#F2F4F8] dark:bg-white/10 text-[#76777C]'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      {item.status === 'Available' ? (
                        <button
                          type="button"
                          onClick={() => handlePurgeBarcode(item)}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#FFDAD6]/60 text-[#BA1A1A] text-[11px] font-semibold hover:bg-[#FFDAD6]"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Purge</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#76777C]">Assigned (Locked)</span>
                      )}
                    </td>
                  </tr>
                ))}
                {paginatedPool.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#76777C]">
                      {poolSearch
                        ? `No barcodes found matching "${poolSearch}".`
                        : 'No barcodes in UPC_Pool yet. Connect your Google Sheet in Sheet Settings or add a barcode above.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Div 1 Pagination Footer (Max 10 per page) */}
          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-[#76777C] dark:text-[#8A90A2]">
            <span>
              Showing{' '}
              <strong className="text-[#191C1F] dark:text-white">
                {filteredPool.length > 0 ? (poolPage - 1) * poolPageSize + 1 : 0}
              </strong>{' '}
              to{' '}
              <strong className="text-[#191C1F] dark:text-white">
                {Math.min(poolPage * poolPageSize, filteredPool.length)}
              </strong>{' '}
              of{' '}
              <strong className="text-[#191C1F] dark:text-white">
                {filteredPool.length}
              </strong>{' '}
              UPC barcodes
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={poolPage <= 1}
                onClick={() => setPoolPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white font-semibold disabled:opacity-30 hover:bg-[#E0E2E6] transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>

              <div className="flex items-center gap-1">
                {Array.from({ length: totalPoolPages }, (_, i) => i + 1)
                  .filter((p) => p === 1 || p === totalPoolPages || Math.abs(p - poolPage) <= 1)
                  .map((p, idx, arr) => (
                    <React.Fragment key={p}>
                      {idx > 0 && arr[idx - 1] !== p - 1 && (
                        <span className="px-1 text-[#76777C]">&hellip;</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setPoolPage(p)}
                        className={`w-7 h-7 rounded-full text-xs font-mono-tabular font-bold transition-all ${
                          poolPage === p
                            ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821] shadow-xs'
                            : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#76777C] hover:text-[#191C1F]'
                        }`}
                      >
                        {p}
                      </button>
                    </React.Fragment>
                  ))}
              </div>

              <button
                type="button"
                disabled={poolPage >= totalPoolPages}
                onClick={() => setPoolPage((p) => Math.min(totalPoolPages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white font-semibold disabled:opacity-30 hover:bg-[#E0E2E6] transition-colors"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 flex items-center gap-4">
          <div className="w-11 h-11 rounded-full bg-[#FFDAD6] text-[#BA1A1A] flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#191C1F] dark:text-white">
              Protected Resource: Raw UPC_Pool Tab Locked
            </h2>
            <p className="text-xs text-[#46464B] dark:text-[#8A90A2] mt-0.5">
              Your account is signed in as a <strong>Catalog Member</strong>. Raw rows inside the locked <code>UPC_Pool</code> tab are strictly restricted to Administrators and the Google Cloud Service Account. Use the <strong>Assign UPC</strong> screen to claim the next available barcode automatically.
            </p>
          </div>
        </div>
      )}

      {/* 2nd Div: Assigned Marketplace Catalog (Clearly Separated Amazon vs Walmart with 10/page Pagination) */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs space-y-4">
        {/* Header & Distinct Channel Segmented Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
                Assigned Marketplace Catalog
              </h2>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#EFF6FF] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#60A5FA]">
                10 per page
              </span>
            </div>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-0.5">
              Identifiable catalog records synced across Amazon &amp; Walmart tabs
            </p>
          </div>

          {/* Clear Channel Filter Tabs: All, Amazon, Walmart */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#76777C] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={marketplaceSearch}
                onChange={(e) => {
                  setMarketplaceSearch(e.target.value);
                  setCatalogPage(1);
                }}
                placeholder="Search catalog, UPC, Product Name, SKU..."
                className="pl-9 pr-4 py-2 h-9 leading-normal rounded-full bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs text-[#191C1F] dark:text-white placeholder-[#76777C] w-64 focus:outline-none"
              />
            </div>

            <div className="flex items-center bg-[#F2F4F8] dark:bg-[#151821] p-1 rounded-full border border-[#E2E6ED] dark:border-white/5">
              <button
                type="button"
                onClick={() => {
                  setMarketplaceFilter('ALL');
                  setCatalogPage(1);
                }}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                  marketplaceFilter === 'ALL'
                    ? 'bg-white dark:bg-[#1B1E26] text-[#191C1F] dark:text-white shadow-xs'
                    : 'text-[#76777C] hover:text-[#191C1F]'
                }`}
              >
                All ({listings.length})
              </button>

              <button
                type="button"
                onClick={() => {
                  setMarketplaceFilter('Amazon');
                  setCatalogPage(1);
                }}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                  marketplaceFilter === 'Amazon'
                    ? 'bg-[#FEF3C7] dark:bg-[#FFAA2C]/20 text-[#B45309] dark:text-[#FFAA2C] shadow-xs'
                    : 'text-[#76777C] hover:text-[#B45309]'
                }`}
              >
                <ShoppingCart className="w-3 h-3 text-[#FFAA2C]" />
                <span>Amazon ({amazonListingsCount})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMarketplaceFilter('Walmart');
                  setCatalogPage(1);
                }}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                  marketplaceFilter === 'Walmart'
                    ? 'bg-[#EFF6FF] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#60A5FA] shadow-xs'
                    : 'text-[#76777C] hover:text-[#1D4ED8]'
                }`}
              >
                <Store className="w-3 h-3 text-[#3B82F6]" />
                <span>Walmart ({walmartListingsCount})</span>
              </button>
            </div>
          </div>
        </div>

        {/* Clear Channel Identification Badges Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="p-3 rounded-2xl bg-[#FEF3C7]/40 dark:bg-[#FFAA2C]/10 border border-[#FFAA2C]/30 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-full bg-[#FFAA2C]/20 text-[#B45309] dark:text-[#FFAA2C] flex items-center justify-center shrink-0">
                <ShoppingCart className="w-4 h-4" />
              </div>
              <div>
                <span className="font-bold text-[#B45309] dark:text-[#FFAA2C]">
                  Amazon Marketplace Tab
                </span>
                <div className="text-[11px] text-[#76777C] dark:text-gray-300">
                  Headers: UPC | Product Name | Country | SKU | Date (No ASIN/SKU needed)
                </div>
              </div>
            </div>
            <span className="font-mono-tabular font-bold text-sm text-[#B45309] dark:text-[#FFAA2C]">
              {amazonListingsCount} Items
            </span>
          </div>

          <div className="p-3 rounded-2xl bg-[#EFF6FF]/50 dark:bg-[#3B82F6]/10 border border-[#3B82F6]/30 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-full bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                <Store className="w-4 h-4" />
              </div>
              <div>
                <span className="font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
                  Walmart Marketplace Tab
                </span>
                <div className="text-[11px] text-[#76777C] dark:text-gray-300">
                  Headers: UPC | Product Name | Country | SKU | Date (Manual SKU only)
                </div>
              </div>
            </div>
            <span className="font-mono-tabular font-bold text-sm text-[#1D4ED8] dark:text-[#60A5FA]">
              {walmartListingsCount} Items
            </span>
          </div>
        </div>

        {/* Paginated Marketplace Catalog Table matching Google Sheet 5 Headers */}
        <div className="overflow-x-auto rounded-2xl border border-[#E2E6ED]/80 dark:border-white/5">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#F7F9FD] dark:bg-[#151821] border-b border-[#E2E6ED] dark:border-white/10 text-[11px] font-bold uppercase text-[#76777C]">
                <th className="py-2.5 px-3">UPC</th>
                <th className="py-2.5 px-3">Product Name</th>
                <th className="py-2.5 px-3">Country</th>
                <th className="py-2.5 px-3">SKU (Walmart Only)</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6ED]/60 dark:divide-white/5">
              {paginatedListings.map((l) => {
                const isAmazon = l.platform === 'Amazon';
                return (
                  <tr
                    key={l.id}
                    className="hover:bg-[#F7F9FD] dark:hover:bg-white/5 transition-colors"
                  >
                    {/* Header 1: UPC Code */}
                    <td className="py-3 px-3 font-mono-tabular font-bold text-[#191C1F] dark:text-white whitespace-nowrap">
                      {l.upcCode}
                    </td>

                    {/* Header 2: Product Name */}
                    <td className="py-3 px-3 font-medium text-[#191C1F] dark:text-gray-200 max-w-[260px] truncate">
                      {l.listingName}
                    </td>

                    {/* Header 3: Country / Channel */}
                    <td className="py-3 px-3 whitespace-nowrap">
                      {isAmazon ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] dark:bg-[#FFAA2C]/20 text-[#B45309] dark:text-[#FFAA2C] font-bold text-[11px]">
                          <ShoppingCart className="w-3.5 h-3.5" />
                          <span>Amazon &middot; {l.marketplace}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#EFF6FF] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#60A5FA] font-bold text-[11px]">
                          <Store className="w-3.5 h-3.5" />
                          <span>Walmart &middot; {l.marketplace}</span>
                        </span>
                      )}
                    </td>

                    {/* Header 4: SKU (Walmart Only, manual entry) */}
                    <td className="py-3 px-3 font-mono-tabular whitespace-nowrap">
                      {!isAmazon && l.sku && l.sku !== '-' ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#EFF6FF] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#93C5FD] font-bold border border-[#3B82F6]/30">
                          {l.sku}
                        </span>
                      ) : (
                        <span className="text-[#9CA3AF] dark:text-[#6B7280] italic text-xs">
                          —
                        </span>
                      )}
                    </td>

                    {/* Header 5: Date */}
                    <td className="py-3 px-3 font-mono-tabular text-[#76777C] whitespace-nowrap">
                      {l.dateAssigned}
                    </td>

                    {/* Status / State */}
                    <td className="py-3 px-3 text-right whitespace-nowrap font-bold">
                      <span
                        className={
                          l.status === 'Active'
                            ? 'text-[#006E2F] dark:text-[#4AE176]'
                            : l.status === 'Flagged'
                            ? 'text-[#D97706]'
                            : 'text-[#BA1A1A]'
                        }
                      >
                        {l.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {paginatedListings.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#76777C]">
                    {marketplaceSearch
                      ? `No listings found matching "${marketplaceSearch}".`
                      : marketplaceFilter !== 'ALL'
                      ? `No ${marketplaceFilter} listings synced yet.`
                      : 'No marketplace listings synced yet. Connect your Google Sheet in Sheet Settings to pull your live Amazon and Walmart tabs.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Div 2 Pagination Footer (Max 10 per page) */}
        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-[#76777C] dark:text-[#8A90A2]">
          <span>
            Showing{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {filteredListings.length > 0 ? (catalogPage - 1) * catalogPageSize + 1 : 0}
            </strong>{' '}
            to{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {Math.min(catalogPage * catalogPageSize, filteredListings.length)}
            </strong>{' '}
            of{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {filteredListings.length}
            </strong>{' '}
            {marketplaceFilter === 'ALL' ? 'catalog' : marketplaceFilter} listings
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={catalogPage <= 1}
              onClick={() => setCatalogPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white font-semibold disabled:opacity-30 hover:bg-[#E0E2E6] transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>

            <div className="flex items-center gap-1">
              {Array.from({ length: totalCatalogPages }, (_, i) => i + 1)
                .filter((p) => p === 1 || p === totalCatalogPages || Math.abs(p - catalogPage) <= 1)
                .map((p, idx, arr) => (
                  <React.Fragment key={p}>
                    {idx > 0 && arr[idx - 1] !== p - 1 && (
                      <span className="px-1 text-[#76777C]">&hellip;</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setCatalogPage(p)}
                      className={`w-7 h-7 rounded-full text-xs font-mono-tabular font-bold transition-all ${
                        catalogPage === p
                          ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821] shadow-xs'
                          : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#76777C] hover:text-[#191C1F]'
                      }`}
                    >
                      {p}
                    </button>
                  </React.Fragment>
                ))}
            </div>

            <button
              type="button"
              disabled={catalogPage >= totalCatalogPages}
              onClick={() => setCatalogPage((p) => Math.min(totalCatalogPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white font-semibold disabled:opacity-30 hover:bg-[#E0E2E6] transition-colors"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};


export const SupportView: React.FC<{ sheetConfig: SheetConfig }> = ({
  sheetConfig,
}) => {
  return (
    <div className="space-y-6 pb-8">
      {/* Top Header */}
      <div>
        <h1 className="text-[26px] font-bold tracking-tight text-[#191C1F] dark:text-white leading-tight">
          User Guide &amp; System Documentation
        </h1>
        <p className="text-[13px] text-[#46464B] dark:text-[#8A90A2] mt-0.5">
          Step-by-step instructions for managing multi-channel UPC barcodes with live Google Sheets sync
        </p>
      </div>

      {/* 4-Step Quick Start How-To-Use Guide */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-[#E0F2FE] dark:bg-[#0284C7]/20 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
              How to Use UPC Flow (Step-by-Step Operating Guide)
            </h2>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2]">
              Simple instructions designed for admins, managers, and team members
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
          {/* Step 1 */}
          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED]/80 dark:border-white/5 space-y-2 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <span className="w-6 h-6 rounded-full bg-[#006E2F] text-white text-xs font-bold flex items-center justify-center">
                  1
                </span>
                <FileSpreadsheet className="w-4 h-4 text-[#006E2F]" />
              </div>
              <h3 className="text-xs font-bold text-[#191C1F] dark:text-white mt-2">
                Connect Google Sheet
              </h3>
              <p className="text-[11px] text-[#46464B] dark:text-gray-300 leading-relaxed mt-1">
                Go to <strong>Sheet Settings</strong> and paste your Google Sheet URL. Click <strong>Authorize Google Auth</strong> at top right to grant live read/write permissions.
              </p>
            </div>
            <div className="text-[10px] text-[#006E2F] dark:text-[#4AE176] font-semibold pt-2 border-t border-[#E2E6ED]/60 dark:border-white/5">
              ✓ Auto-detects existing locked UPC tabs
            </div>
          </div>

          {/* Step 2 */}
          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED]/80 dark:border-white/5 space-y-2 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <span className="w-6 h-6 rounded-full bg-[#006E2F] text-white text-xs font-bold flex items-center justify-center">
                  2
                </span>
                <Lock className="w-4 h-4 text-[#D97706]" />
              </div>
              <h3 className="text-xs font-bold text-[#191C1F] dark:text-white mt-2">
                Manage Barcode Reserve
              </h3>
              <p className="text-[11px] text-[#46464B] dark:text-gray-300 leading-relaxed mt-1">
                Unassigned 12-digit GS1 barcodes live safely in your locked <code>UPC</code> tab. Admins can add new batch codes or purge unused barcodes anytime.
              </p>
            </div>
            <div className="text-[10px] text-[#D97706] font-semibold pt-2 border-t border-[#E2E6ED]/60 dark:border-white/5">
              ✓ No duplicate UPC_Pool tabs created
            </div>
          </div>

          {/* Step 3 */}
          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED]/80 dark:border-white/5 space-y-2 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <span className="w-6 h-6 rounded-full bg-[#006E2F] text-white text-xs font-bold flex items-center justify-center">
                  3
                </span>
                <QrCode className="w-4 h-4 text-[#1D4ED8]" />
              </div>
              <h3 className="text-xs font-bold text-[#191C1F] dark:text-white mt-2">
                Assign UPC to Marketplace
              </h3>
              <p className="text-[11px] text-[#46464B] dark:text-gray-300 leading-relaxed mt-1">
                Open <strong>Assign UPC</strong>. Choose channel (Both, Amazon, or Walmart), enter Product Name, Country (US, CA, UK, MX), and click <strong>Assign</strong> to save.
              </p>
            </div>
            <div className="text-[10px] text-[#1D4ED8] dark:text-[#60A5FA] font-semibold pt-2 border-t border-[#E2E6ED]/60 dark:border-white/5">
              ✓ 1-Click Multi-channel allocation
            </div>
          </div>

          {/* Step 4 */}
          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED]/80 dark:border-white/5 space-y-2 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <span className="w-6 h-6 rounded-full bg-[#006E2F] text-white text-xs font-bold flex items-center justify-center">
                  4
                </span>
                <RefreshCw className="w-4 h-4 text-[#006E2F]" />
              </div>
              <h3 className="text-xs font-bold text-[#191C1F] dark:text-white mt-2">
                Edit &amp; Live Sheet Sync
              </h3>
              <p className="text-[11px] text-[#46464B] dark:text-gray-300 leading-relaxed mt-1">
                To edit a Product Name or Country (e.g., change US to Canada), click the Edit icon in <strong>Inventory</strong>. Edits instantly update your linked Google Sheet!
              </p>
            </div>
            <div className="text-[10px] text-[#006E2F] dark:text-[#4AE176] font-semibold pt-2 border-t border-[#E2E6ED]/60 dark:border-white/5">
              ✓ Real-time bi-directional updates
            </div>
          </div>
        </div>
      </div>

      {/* Grid: 5 Core Sheet Tabs & Multi-Channel Rules */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Left Card: 5 Core Sheet Tabs */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#E8F8EE] text-[#006E2F] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
                5 Core Google Sheet Tabs Schema
              </h2>
              <p className="text-xs text-[#76777C]">
                Standard headers recognized automatically by the Google Sheets REST API
              </p>
            </div>
          </div>

          <ul className="space-y-2.5 text-xs text-[#46464B] dark:text-gray-300">
            <li className="p-3 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821]">
              <strong className="text-[#191C1F] dark:text-white block">1. UPC / UPC_Pool (Locked Tab):</strong>
              <code className="text-[11px] text-[#006E2F] dark:text-[#4AE176]">
                UPC_Code | Batch_Notes | Date_Added | Status
              </code>
              <span className="block text-[11px] text-[#76777C] mt-1">
                Holds unassigned reserve barcodes. Codes auto-delete upon allocation.
              </span>
            </li>
            <li className="p-3 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821]">
              <strong className="text-[#191C1F] dark:text-white block">2. Amazon Master Tab:</strong>
              <code className="text-[11px] text-[#B45309] dark:text-[#FFAA2C]">
                UPC | Product Name | Country | SKU | Date
              </code>
              <span className="block text-[11px] text-[#76777C] mt-1">
                Stores live Amazon listings across US, CA, UK, etc. (No ASIN required).
              </span>
            </li>
            <li className="p-3 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821]">
              <strong className="text-[#191C1F] dark:text-white block">3. Walmart Catalog Tab:</strong>
              <code className="text-[11px] text-[#1D4ED8] dark:text-[#60A5FA]">
                UPC | Product Name | Country | SKU | Date
              </code>
              <span className="block text-[11px] text-[#76777C] mt-1">
                Stores Walmart listings with custom manual SKU numbers.
              </span>
            </li>
            <li className="p-3 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821]">
              <strong className="text-[#191C1F] dark:text-white block">4. Users_Permissions Tab:</strong>
              <code className="text-[11px] text-[#46464B] dark:text-gray-300">
                Google_Email | Full_Name | Role | Status | Added_By | Date_Added
              </code>
              <span className="block text-[11px] text-[#76777C] mt-1">
                Controls role permissions (Administrator vs. Catalog Member).
              </span>
            </li>
            <li className="p-3 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821]">
              <strong className="text-[#191C1F] dark:text-white block">5. Audit_Log Tab:</strong>
              <code className="text-[11px] text-[#46464B] dark:text-gray-300">
                Timestamp | Action_Type | User_Email | UPC_Code | Details | Result
              </code>
              <span className="block text-[11px] text-[#76777C] mt-1">
                Immutable record of every allocation, update, and deletion event.
              </span>
            </li>
          </ul>
        </div>

        {/* Right Card: Multi-Channel Barcode Rules */}
        <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
                  Multi-Channel Compliance &amp; Governance Rules
                </h2>
                <p className="text-xs text-[#76777C]">
                  Automated validation protecting GS1 barcode standards
                </p>
              </div>
            </div>

            <div className="space-y-3 text-xs text-[#46464B] dark:text-gray-300 leading-relaxed">
              <div className="p-3.5 rounded-2xl bg-[#E8F8EE] dark:bg-[#006E2F]/15 border border-[#006E2F]/20 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#006E2F] dark:text-[#4AE176] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#006E2F] dark:text-[#4AE176] block">
                    Cross-Platform Reuse Allowed (Golden Rule)
                  </strong>
                  The exact same 12-digit GS1 UPC barcode can be allocated to both Amazon and Walmart simultaneously for the same product.
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#EFF6FF] dark:bg-[#3B82F6]/15 border border-[#3B82F6]/20 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#1D4ED8] dark:text-[#60A5FA] block">
                    Cross-Marketplace Regional Sharing
                  </strong>
                  The same UPC can be shared across different regional marketplaces (e.g., Amazon US, Amazon CA, Amazon UK).
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#FFDAD6]/60 dark:bg-[#BA1A1A]/15 border border-[#BA1A1A]/20 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-[#BA1A1A] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#BA1A1A] block">
                    Duplicate Collision Hard Block
                  </strong>
                  Assigning the same UPC twice to the identical Platform + Marketplace (e.g. Amazon US twice) triggers an immediate block.
                </div>
              </div>
            </div>
          </div>

          {sheetConfig.sheetUrl && (
            <a
              href={sheetConfig.sheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-all shadow-xs"
            >
              <span>Inspect Linked Google Sheet</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* Troubleshooting & Frequently Asked Questions (FAQ) */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-[#FEF3C7] dark:bg-[#FFAA2C]/20 text-[#B45309] dark:text-[#FFAA2C] flex items-center justify-center shrink-0">
            <HelpCircle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
              Troubleshooting &amp; Frequently Asked Questions
            </h2>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2]">
              Quick solutions for Google OAuth, tab sync, and product editing
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED]/80 dark:border-white/5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#191C1F] dark:text-white">
              <KeyRound className="w-4 h-4 text-[#006E2F]" />
              <span>Google Authorization Error?</span>
            </div>
            <p className="text-[11px] text-[#46464B] dark:text-gray-300 leading-relaxed">
              If a red authorization banner appears when saving edits, click <strong>Re-Authorize Google Auth</strong> at the top right of your app bar to refresh your access token.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED]/80 dark:border-white/5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#191C1F] dark:text-white">
              <Info className="w-4 h-4 text-[#1D4ED8]" />
              <span>Locked Tab Names Reused?</span>
            </div>
            <p className="text-[11px] text-[#46464B] dark:text-gray-300 leading-relaxed">
              Yes! If your sheet already has a locked tab like <code>🔒 UPC</code> or <code>UPC Pull</code>, UPC Flow reuses it dynamically without creating duplicate tabs.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-[#F7F9FD] dark:bg-[#151821] border border-[#E2E6ED]/80 dark:border-white/5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#191C1F] dark:text-white">
              <Users className="w-4 h-4 text-[#D97706]" />
              <span>Team Roles &amp; Access?</span>
            </div>
            <p className="text-[11px] text-[#46464B] dark:text-gray-300 leading-relaxed">
              <strong>Administrators</strong> have full access to raw UPC pool management, while <strong>Catalog Members</strong> can assign and view listings without modifying reserve barcodes.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
