import React, { useState, useMemo, useEffect } from 'react';
import {
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Search,
  SquarePen,
  RefreshCw,
  BarChart3,
  Hourglass,
  Layers,
  X,
  FileSpreadsheet,
  ArrowRight,
  KeyRound,
  Sparkles,
  Store,
  Boxes,
  Barcode,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  UpcPoolItem,
  MarketplaceListing,
  SheetConfig,
  PlatformType,
  MarketplaceCode,
  PendingConfirmation,
} from '../types';
import {
  validateMultiChannelAllocation,
  allocateBarcodeAndCreateListing,
  recordAuditLog,
  updateListingDetails,
  addBarcodeToPool,
  deleteBarcodeFromPool,
} from '../services/catalogRepository';
import {
  appendListingRowToGoogleSheet,
  appendAuditRowToGoogleSheet,
  updateUpcPoolStatusInGoogleSheet,
  ensureMarketplaceTabHeaders,
} from '../services/googleSheetsService';

interface AssignUpcViewProps {
  poolItems: UpcPoolItem[];
  listings: MarketplaceListing[];
  sheetConfig: SheetConfig;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  channelFilter: 'ALL' | 'Amazon' | 'Walmart';
  onChannelFilterChange: (c: 'ALL' | 'Amazon' | 'Walmart') => void;
  onRequestConfirmation: (confirm: PendingConfirmation) => void;
  onShowToast: (msg: string, type?: 'success' | 'error') => void;
  onNavigateToSettings?: () => void;
  onTriggerGoogleLogin?: () => void;
  isGoogleAuthorized?: boolean;
}

type TargetChannelOption = 'Both' | 'Amazon' | 'Walmart';
type UpcSourceMode = 'pool' | 'manual' | 'catalog';

const ALL_MARKETPLACES: MarketplaceCode[] = ['US', 'CA', 'UK', 'DE', 'JP', 'AU', 'MX'];

export const AssignUpcView: React.FC<AssignUpcViewProps> = ({
  poolItems,
  listings,
  sheetConfig,
  searchQuery,
  onSearchChange,
  channelFilter,
  onChannelFilterChange,
  onRequestConfirmation,
  onShowToast,
  onNavigateToSettings,
  onTriggerGoogleLogin,
  isGoogleAuthorized = false,
}) => {
  const availablePoolItems = useMemo(
    () => poolItems.filter((p) => p.status === 'Available'),
    [poolItems]
  );

  // Target Channel: Both (Amazon & Walmart) vs Amazon Only vs Walmart Only
  const [targetChannel, setTargetChannel] = useState<TargetChannelOption>('Both');

  // UPC Selection Source: from pool, manual input, or existing catalog item
  const [upcSource, setUpcSource] = useState<UpcSourceMode>(
    availablePoolItems.length > 0 ? 'pool' : 'manual'
  );
  const [selectedPoolIndex, setSelectedPoolIndex] = useState(0);
  const [manualUpcInput, setManualUpcInput] = useState('');
  const [selectedCatalogListingId, setSelectedCatalogListingId] = useState<string>(
    listings[0]?.id || ''
  );

  // If pool has available items and user hasn't typed manual input, auto-select pool
  useEffect(() => {
    if (availablePoolItems.length > 0 && !manualUpcInput) {
      if (upcSource === 'manual') {
        setUpcSource('pool');
      }
    }
  }, [availablePoolItems.length, manualUpcInput, upcSource]);

  // Keep selectedPoolIndex within valid range
  useEffect(() => {
    if (selectedPoolIndex >= availablePoolItems.length && availablePoolItems.length > 0) {
      setSelectedPoolIndex(0);
    }
  }, [availablePoolItems.length, selectedPoolIndex]);

  // Form Fields: Product Title, Walmart SKU (manual), Region (SKU is ONLY for Walmart!)
  const [listingTitle, setListingTitle] = useState('');
  const [walmartSku, setWalmartSku] = useState(''); // Only asked for Walmart; manual, NOT auto-generated!
  const [marketplace, setMarketplace] = useState<MarketplaceCode>('US');
  const [copiedUpc, setCopiedUpc] = useState(false);
  const [isAddingHeaders, setIsAddingHeaders] = useState(false);

  // Table filter & pagination
  const [tableFilter, setTableFilter] = useState<'ALL' | 'Amazon' | 'Walmart'>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [queueSearch, setQueueSearch] = useState('');
  const [queueDisplayLimit, setQueueDisplayLimit] = useState(50);
  const [editingListing, setEditingListing] = useState<MarketplaceListing | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSku, setEditSku] = useState('');
  const [editMarketplace, setEditMarketplace] = useState<MarketplaceCode>('US');
  const [editStatus, setEditStatus] = useState<'Active' | 'Blocked' | 'Flagged'>('Active');

  const indexedQueueItems = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    const result: Array<{ item: UpcPoolItem; originalIndex: number }> = [];
    for (let i = 0; i < availablePoolItems.length; i++) {
      const item = availablePoolItems[i];
      if (
        !q ||
        item.upcCode.toLowerCase().includes(q) ||
        (item.batchNotes && item.batchNotes.toLowerCase().includes(q)) ||
        String(i + 1) === q
      ) {
        result.push({ item, originalIndex: i });
      }
    }
    return result;
  }, [availablePoolItems, queueSearch]);

  const visibleQueueItems = useMemo(() => {
    const slice = indexedQueueItems.slice(0, queueDisplayLimit);
    if (
      !queueSearch.trim() &&
      selectedPoolIndex >= queueDisplayLimit &&
      availablePoolItems[selectedPoolIndex]
    ) {
      return [
        {
          item: availablePoolItems[selectedPoolIndex],
          originalIndex: selectedPoolIndex,
        },
        ...slice,
      ];
    }
    return slice;
  }, [indexedQueueItems, queueDisplayLimit, queueSearch, selectedPoolIndex, availablePoolItems]);

  const activePoolItem =
    availablePoolItems[selectedPoolIndex] || availablePoolItems[0] || null;

  const catalogListing = useMemo(
    () => listings.find((l) => l.id === selectedCatalogListingId) || listings[0] || null,
    [listings, selectedCatalogListingId]
  );

  // Determined Active UPC Code
  const currentUpcCode = useMemo(() => {
    if (upcSource === 'pool') {
      return activePoolItem?.upcCode || '';
    }
    if (upcSource === 'catalog') {
      return catalogListing?.upcCode || '';
    }
    return manualUpcInput.trim();
  }, [upcSource, activePoolItem, catalogListing, manualUpcInput]);

  const effectiveTitle = useMemo(() => {
    if (upcSource === 'catalog' && catalogListing && !listingTitle) {
      return catalogListing.listingName;
    }
    return listingTitle;
  }, [upcSource, catalogListing, listingTitle]);

  // Real-time GS1 / Conflict Validation
  const conflictValidation = useMemo(() => {
    if (!currentUpcCode) {
      return {
        isValid: true,
        statusLabel: 'Awaiting 12-Digit UPC Code',
        message:
          'Select a barcode from the pool, type/paste a 12-digit UPC, or pick an existing product.',
      };
    }

    if (currentUpcCode.length < 8 || currentUpcCode.length > 14) {
      return {
        isValid: false,
        statusLabel: 'Invalid Barcode Format',
        message: 'A standard GS1 UPC barcode must be 12 digits (or 8-14 digits).',
      };
    }

    // Check conflict against selected channel(s)
    if (targetChannel === 'Both') {
      const amzCheck = validateMultiChannelAllocation(
        currentUpcCode,
        'Amazon',
        marketplace,
        '',
        listings
      );
      const wmtCheck = validateMultiChannelAllocation(
        currentUpcCode,
        'Walmart',
        marketplace,
        '',
        listings
      );
      if (!amzCheck.isValid) return amzCheck;
      if (!wmtCheck.isValid) return wmtCheck;

      return {
        isValid: true,
        statusLabel: 'Safe for Multi-Channel Sync',
        message: `Multi-Channel Golden Rule: UPC ${currentUpcCode} will be allocated to both Amazon and Walmart simultaneously. Fully GS1 compliant.`,
      };
    }

    const platform: PlatformType = targetChannel;
    return validateMultiChannelAllocation(
      currentUpcCode,
      platform,
      marketplace,
      '',
      listings
    );
  }, [currentUpcCode, targetChannel, marketplace, listings]);

  // Counts from Google Sheet
  const amazonCount = useMemo(
    () => listings.filter((l) => l.platform === 'Amazon').length,
    [listings]
  );
  const walmartCount = useMemo(
    () => listings.filter((l) => l.platform === 'Walmart').length,
    [listings]
  );
  const uniqueAssignedUpcs = useMemo(
    () => new Set(listings.map((l) => l.upcCode)).size,
    [listings]
  );
  const totalAssignedCount = useMemo(
    () =>
      Math.max(
        poolItems.filter((p) => p.status === 'Assigned').length,
        uniqueAssignedUpcs,
        Math.max(amazonCount, walmartCount)
      ),
    [poolItems, uniqueAssignedUpcs, amazonCount, walmartCount]
  );
  const unusedPoolCount = availablePoolItems.length;
  const totalPoolCapacity = totalAssignedCount + unusedPoolCount;
  const assignedPct =
    totalPoolCapacity > 0
      ? Math.round((totalAssignedCount / totalPoolCapacity) * 100)
      : 0;

  const amazonSharePct =
    amazonCount + walmartCount > 0
      ? Math.round((amazonCount / (amazonCount + walmartCount)) * 100)
      : 0;
  const walmartSharePct =
    amazonCount + walmartCount > 0 ? 100 - amazonSharePct : 0;

  const isSheetConnected =
    Boolean(sheetConfig.spreadsheetId) &&
    sheetConfig.status === 'Connected & Syncing (Live)';

  const filteredListings = useMemo(() => {
    return listings.filter((item) => {
      if (channelFilter !== 'ALL' && item.platform !== channelFilter) return false;
      if (tableFilter !== 'ALL' && item.platform !== tableFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.upcCode.toLowerCase().includes(q) ||
          item.listingName.toLowerCase().includes(q) ||
          item.sku.toLowerCase().includes(q) ||
          item.itemId.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [listings, channelFilter, tableFilter, searchQuery]);

  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(filteredListings.length / pageSize));
  const paginatedListings = filteredListings.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const handleCopyUpc = () => {
    if (!currentUpcCode) return;
    navigator.clipboard.writeText(currentUpcCode);
    setCopiedUpc(true);
    setTimeout(() => setCopiedUpc(false), 1800);
  };

  const handleResetForm = () => {
    setListingTitle('');
    setWalmartSku('');
    setManualUpcInput('');
    setMarketplace('US');
    setSelectedPoolIndex(0);
    setUpcSource(availablePoolItems.length > 0 ? 'pool' : 'manual');
  };

  const handleAddHeadersToSheet = async () => {
    if (!sheetConfig.spreadsheetId) {
      onShowToast('Please connect a Google Sheet first in Sheet Settings.', 'error');
      return;
    }
    setIsAddingHeaders(true);
    try {
      const res = await ensureMarketplaceTabHeaders(sheetConfig.spreadsheetId);
      if (res.success) {
        onShowToast(res.message, 'success');
      } else {
        onShowToast(res.message, 'error');
      }
    } catch (err) {
      onShowToast(
        err instanceof Error ? err.message : 'Failed to write headers to Google Sheet',
        'error'
      );
    } finally {
      setIsAddingHeaders(false);
    }
  };

  const handleAssignSubmit = async () => {
    const cleanUpc = currentUpcCode.trim();
    if (!cleanUpc || cleanUpc.length < 8) {
      onShowToast('Please select or enter a valid 12-digit UPC barcode.', 'error');
      return;
    }

    if (!effectiveTitle.trim()) {
      onShowToast('Please enter the Listing Product Title.', 'error');
      return;
    }

    // When Walmart is selected (either Walmart Only or Both), Walmart SKU is required and manual!
    if ((targetChannel === 'Walmart' || targetChannel === 'Both') && !walmartSku.trim()) {
      onShowToast('Please enter your Walmart SKU (manual entry required for Walmart).', 'error');
      return;
    }

    if (!conflictValidation.isValid && sheetConfig.blockDuplicatesRealtime) {
      await recordAuditLog(
        'Duplicate Overwrite Intercepted',
        cleanUpc,
        conflictValidation.message,
        'BLOCKED'
      );
      onShowToast(conflictValidation.message, 'error');
      return;
    }

    // If user typed a manual UPC that isn't in pool, register it into pool first
    if (!poolItems.some((p) => p.upcCode === cleanUpc)) {
      try {
        await addBarcodeToPool(cleanUpc, effectiveTitle.trim(), 'Manual Entry');
      } catch {
        // Continue
      }
    }

    const titleText = effectiveTitle.trim();
    const finalWalmartSku = walmartSku.trim().toUpperCase();
    const finalAmazonSku = '-'; // SKU is ONLY applicable for Walmart UPC codes

    // Path 1: Assign to BOTH Amazon & Walmart simultaneously (Multi-Channel Golden Rule)
    if (targetChannel === 'Both') {
      const amzRow = listings.filter((l) => l.platform === 'Amazon').length + 2;
      const wmtRow = listings.filter((l) => l.platform === 'Walmart').length + 2;

      onRequestConfirmation({
        title: `Assign UPC to BOTH Amazon & Walmart (${marketplace})`,
        description: `This will append UPC ${cleanUpc} to the 'Amazon' and 'Walmart' tabs in ${sheetConfig.sheetTitle} and mark ONLY that barcode's Status cell as 'Assigned' in the 'UPC' tab (existing rows untouched).`,
        targetTab: 'Amazon Master Tab & Walmart Catalog Tab',
        affectedSummary: `UPC: ${cleanUpc} | Product: "${titleText}" | Walmart SKU: ${finalWalmartSku} | Amazon: Direct Allocation (No SKU)`,
        confirmLabel: 'Assign to Both Channels',
        onConfirm: async () => {
          // 1. Create Amazon Listing
          const createdAmz = await allocateBarcodeAndCreateListing({
            mode: upcSource === 'pool' ? 'POOL_NEXT' : 'EXPAND_EXISTING',
            upcCode: cleanUpc,
            listingName: titleText,
            platform: 'Amazon',
            marketplace,
            itemId: '-', // No ASIN required!
            sku: '-', // No SKU for Amazon
            poolItem: upcSource === 'pool' ? activePoolItem || undefined : undefined,
            nextSheetRow: amzRow,
          });

          // 2. Create Walmart Listing (reusing same UPC)
          const createdWmt = await allocateBarcodeAndCreateListing({
            mode: 'EXPAND_EXISTING',
            upcCode: cleanUpc,
            listingName: titleText,
            platform: 'Walmart',
            marketplace,
            itemId: '-',
            sku: finalWalmartSku,
            nextSheetRow: wmtRow,
          });

          // 3. Safe Write: append ONLY the new listing rows via values.append
          const [resAmz, resWmt] = await Promise.all([
            appendListingRowToGoogleSheet(sheetConfig.spreadsheetId, createdAmz),
            appendListingRowToGoogleSheet(sheetConfig.spreadsheetId, createdWmt),
          ]);

          // 4. Safe Write: update ONLY that specific row's Status cell via values.update (zero row deletion)
          const poolStatusRes = await updateUpcPoolStatusInGoogleSheet(
            sheetConfig.spreadsheetId,
            cleanUpc,
            'Assigned'
          );
          await deleteBarcodeFromPool(cleanUpc).catch(() => {});

          // 5. Record Audit Trail
          const isSuccess = (resAmz.success || resWmt.success) && poolStatusRes.success;
          const auditEntry = await recordAuditLog(
            `Allocated UPC ${cleanUpc} (Amazon + Walmart)`,
            cleanUpc,
            isSuccess
              ? `Multi-Channel Append: Amazon (Row ${amzRow}) & Walmart (Row ${wmtRow}) | Marked 'Assigned' in '${poolStatusRes.tabName || 'UPC'}' tab`
              : `Multi-Channel Append: Amazon (${resAmz.success ? 'OK' : resAmz.error}) & Walmart (${resWmt.success ? 'OK' : resWmt.error}) | Pool Status: ${poolStatusRes.error || 'Pending Auth'}`,
            isSuccess ? 'SUCCESS' : 'BLOCKED'
          );
          await appendAuditRowToGoogleSheet(sheetConfig.spreadsheetId, auditEntry);

          handleResetForm();

          if (resAmz.requiresAuth || resWmt.requiresAuth || poolStatusRes.requiresAuth) {
            onShowToast(
              'Google Sheets OAuth authorization required to update your connected Google Sheet. Please authorize in the popup.',
              'error'
            );
            if (onTriggerGoogleLogin) onTriggerGoogleLogin();
          } else if (resAmz.success && resWmt.success && poolStatusRes.success) {
            onShowToast(
              `Assigned UPC ${cleanUpc} to BOTH Amazon & Walmart! Appended rows and marked Status='Assigned' in '${poolStatusRes.tabName || 'UPC'}' tab.`,
              'success'
            );
          } else if (resAmz.success && resWmt.success && !poolStatusRes.success) {
            onShowToast(
              `Appended to Amazon & Walmart tabs, but could not mark ${cleanUpc} as Assigned in '${poolStatusRes.tabName || 'UPC'}' tab: ${poolStatusRes.error || 'Sheet edit blocked'}`,
              'error'
            );
          } else {
            onShowToast(
              `Saved in memory. Partial sheet response: Amazon (${resAmz.success ? 'OK' : resAmz.error}) / Walmart (${resWmt.success ? 'OK' : resWmt.error})`,
              'error'
            );
          }
        },
      });
      return;
    }

    // Path 2: Single Channel Allocation (Amazon Only or Walmart Only)
    const platform: PlatformType = targetChannel;
    const finalSku = platform === 'Walmart' ? finalWalmartSku : '-';
    const nextRow = listings.filter((l) => l.platform === platform).length + 2;

    onRequestConfirmation({
      title: `Confirm Allocation to ${platform} (${marketplace})`,
      description: `This will append UPC ${cleanUpc} to the '${platform}' tab in ${sheetConfig.sheetTitle} and mark ONLY that barcode's Status cell as 'Assigned' in the 'UPC' tab (existing rows untouched).`,
      targetTab: `${platform} Tab`,
      affectedSummary: `UPC: ${cleanUpc} | ${platform} (${marketplace}) | ${platform === 'Walmart' ? `Walmart SKU: ${finalWalmartSku}` : 'No SKU'} | Title: "${titleText}"`,
      confirmLabel: `Assign & Save to ${platform}`,
      onConfirm: async () => {
        const created = await allocateBarcodeAndCreateListing({
          mode: upcSource === 'pool' ? 'POOL_NEXT' : 'EXPAND_EXISTING',
          upcCode: cleanUpc,
          listingName: titleText,
          platform,
          marketplace,
          itemId: '-', // No ASIN needed
          sku: finalSku,
          poolItem: upcSource === 'pool' ? activePoolItem || undefined : undefined,
          nextSheetRow: nextRow,
        });

        const sheetRes = await appendListingRowToGoogleSheet(sheetConfig.spreadsheetId, created);

        // Safe Write: update ONLY that specific row's Status cell via values.update (zero row deletion)
        const poolStatusRes = await updateUpcPoolStatusInGoogleSheet(
          sheetConfig.spreadsheetId,
          cleanUpc,
          'Assigned'
        );
        await deleteBarcodeFromPool(cleanUpc).catch(() => {});

        const poolCleanOk = poolStatusRes.success;
        const auditEntry = await recordAuditLog(
          `Allocated UPC ${cleanUpc}`,
          cleanUpc,
          sheetRes.success && poolCleanOk
            ? `Appended to '${platform}' tab (Row ${nextRow}) & marked 'Assigned' in '${poolStatusRes.tabName || 'UPC'}' tab — SKU: ${finalSku}`
            : `Sheet Append: ${sheetRes.success ? 'OK' : sheetRes.error} | Pool Status: ${poolStatusRes.error || 'Pending'}`,
          sheetRes.success && poolCleanOk ? 'SUCCESS' : 'BLOCKED'
        );
        await appendAuditRowToGoogleSheet(sheetConfig.spreadsheetId, auditEntry);

        handleResetForm();

        if (sheetRes.requiresAuth || poolStatusRes.requiresAuth) {
          onShowToast(
            'Google Sheets OAuth authorization required to update your connected Google Sheet. Please authorize in the popup.',
            'error'
          );
          if (onTriggerGoogleLogin) onTriggerGoogleLogin();
        } else if (sheetRes.success && poolCleanOk) {
          onShowToast(
            `Assigned UPC ${cleanUpc} to ${platform} (${marketplace}) and marked 'Assigned' in '${poolStatusRes.tabName || 'UPC'}' tab!`,
            'success'
          );
        } else if (sheetRes.success && !poolCleanOk) {
          onShowToast(
            `Appended to '${platform}' tab, but could not mark ${cleanUpc} as Assigned in '${poolStatusRes.tabName || 'UPC'}' tab: ${poolStatusRes.error || 'Sheet edit blocked'}`,
            'error'
          );
        } else {
          onShowToast(`Saved in memory, but Google Sheet write failed: ${sheetRes.error}`, 'error');
        }
      },
    });
  };

  const openEditModal = (item: MarketplaceListing) => {
    setEditingListing(item);
    setEditTitle(item.listingName);
    setEditSku(item.sku);
    setEditMarketplace(item.marketplace);
    setEditStatus(item.status);
  };

  const handleSaveEditedListing = () => {
    if (!editingListing) return;
    const finalSavedSku = editingListing.platform === 'Walmart' ? editSku.trim() : '-';
    onRequestConfirmation({
      title: 'Update Marketplace Listing in Google Sheet',
      description: `Modify Row ${editingListing.sheetRow} in '${editingListing.platform}' tab of ${sheetConfig.sheetTitle}?`,
      targetTab: editingListing.platform,
      affectedSummary: `UPC: ${editingListing.upcCode} | ${editingListing.platform} (${editMarketplace})${
        editingListing.platform === 'Walmart' ? ` | SKU: ${finalSavedSku}` : ''
      }`,
      confirmLabel: 'Save Sheet Row',
      onConfirm: async () => {
        const res = await updateListingDetails(editingListing, {
          listingName: editTitle,
          itemId: '-',
          sku: finalSavedSku,
          marketplace: editMarketplace,
          status: editStatus,
        });
        await recordAuditLog(
          `Updated Listing ${editingListing.upcCode}`,
          editingListing.upcCode,
          `Modified Row ${editingListing.sheetRow} in '${editingListing.platform}' tab${
            editingListing.platform === 'Walmart' ? ` (${finalSavedSku})` : ''
          }`,
          res.success ? 'VERIFIED' : 'BLOCKED'
        );
        setEditingListing(null);

        if (res.success) {
          onShowToast('Listing updated and successfully saved to Google Sheet!', 'success');
        } else if (res.requiresAuth) {
          onShowToast(
            'Updated locally. Google account authorization required to save changes directly into Google Sheet.',
            'error'
          );
          if (onTriggerGoogleLogin) {
            onTriggerGoogleLogin();
          }
        } else {
          onShowToast(`Updated locally, but Google Sheet write failed: ${res.error}`, 'error');
        }
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* Top Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#191C1F] dark:text-white leading-tight">
            Assign UPC &amp; Listing
          </h1>
          <p className="text-[13px] text-[#46464B] dark:text-[#8A90A2] mt-0.5">
            Assign barcodes to Amazon, Walmart, or both channels at once with live Google Sheets sync
          </p>
        </div>

        {/* Search & Channel Segmented Pills */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#76777C] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search UPC, SKU, title..."
              className="pl-9 pr-4 py-2 bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 rounded-full text-xs text-[#191C1F] dark:text-white placeholder-[#76777C] w-60 focus:outline-none focus:ring-2 focus:ring-[#151821] dark:focus:ring-[#4AE176]"
            />
          </div>

          <div className="flex items-center bg-white dark:bg-[#1B1E26] p-1 rounded-full border border-[#E2E6ED] dark:border-white/10">
            {(['ALL', 'Amazon', 'Walmart'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => onChannelFilterChange(ch)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                  channelFilter === ch
                    ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821]'
                    : 'text-[#46464B] dark:text-[#8A90A2] hover:text-[#191C1F] dark:hover:text-white'
                }`}
              >
                {ch === 'ALL' ? 'All Channels' : ch}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Prompt Banner when no Google Sheet is connected yet */}
      {!isSheetConnected && (
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10 flex flex-wrap items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#191C1F] dark:text-white">
                Connect Your Google Sheet to Sync Live Barcodes &amp; Listings
              </h2>
              <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-0.5">
                Paste your Google Sheet link in <strong>Sheet Settings</strong> to pull your live{' '}
                <code>UPC_Pool</code>, <code>Amazon</code>, and <code>Walmart</code> tabs.
              </p>
            </div>
          </div>

          {onNavigateToSettings && (
            <button
              type="button"
              onClick={onNavigateToSettings}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
            >
              <span>Paste Google Sheet Link</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Main 12-Col Grid: Left Allocation Form (8 cols) + Right Vitality Column (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 8 Columns: New Allocation Record Card */}
        <div className="lg:col-span-8 bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 flex flex-col justify-between shadow-xs">
          <div>
            {/* Card Header & Status Badge */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <div className="text-[11px] font-bold tracking-wider uppercase text-[#76777C] dark:text-[#8A90A2]">
                  1-CLICK DIRECT WRITE &middot;{' '}
                  <span className="text-[#006E2F] dark:text-[#4AE176]">
                    {isSheetConnected ? 'SheetLive' : 'Standby'}
                  </span>
                </div>
                <h2 className="text-xl font-bold text-[#191C1F] dark:text-white mt-0.5">
                  New Allocation Record
                </h2>
              </div>

              {/* Conflict Status Badge */}
              <div
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold border ${
                  conflictValidation.isValid
                    ? 'bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176] border-[#22C55E]/30'
                    : 'bg-[#FFDAD6]/70 dark:bg-[#BA1A1A]/20 text-[#BA1A1A] dark:text-[#FFB4A3] border-[#BA1A1A]/30'
                }`}
              >
                {conflictValidation.isValid ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{conflictValidation.statusLabel}</span>
              </div>
            </div>

            {/* Step 1: UPC Barcode Selector */}
            <div className="mb-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <label className="text-xs font-bold text-[#191C1F] dark:text-gray-200">
                  1. UPC Barcode
                </label>
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setUpcSource('pool')}
                    className={`px-3 py-1 rounded-full font-semibold transition-all ${
                      upcSource === 'pool'
                        ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821]'
                        : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#76777C] hover:text-[#191C1F]'
                    }`}
                  >
                    From Pool ({availablePoolItems.length} left)
                  </button>
                  <button
                    type="button"
                    onClick={() => setUpcSource('manual')}
                    className={`px-3 py-1 rounded-full font-semibold transition-all ${
                      upcSource === 'manual'
                        ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821]'
                        : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#76777C] hover:text-[#191C1F]'
                    }`}
                  >
                    Enter / Paste UPC
                  </button>
                  {listings.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setUpcSource('catalog')}
                      className={`px-3 py-1 rounded-full font-semibold transition-all ${
                        upcSource === 'catalog'
                          ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821]'
                          : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#76777C] hover:text-[#191C1F]'
                      }`}
                    >
                      Reuse Existing
                    </button>
                  )}
                </div>
              </div>

              {/* UPC Mode: From Pool */}
              {upcSource === 'pool' && (
                <div className="bg-[#F2F4F8] dark:bg-[#151821] rounded-[22px] p-5 border border-[#E2E6ED] dark:border-white/5">
                  {availablePoolItems.length > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold tracking-wider text-[#76777C] dark:text-[#8A90A2] uppercase">
                            UPC-A BARCODE (12 DIGITS)
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]">
                            Pulled from 'UPC' Tab
                          </span>
                        </div>
                        <div className="font-mono-tabular text-2xl sm:text-[34px] font-extrabold tracking-widest text-[#191C1F] dark:text-white mt-1">
                          {currentUpcCode}
                        </div>
                        <div className="text-[11px] text-[#76777C] dark:text-[#8A90A2] mt-1">
                          Queue position: <strong>#{selectedPoolIndex + 1} of {availablePoolItems.length.toLocaleString()}</strong> available &middot; Marks only this row&apos;s Status cell as Assigned on write
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleCopyUpc}
                          title="Copy UPC Barcode"
                          className="p-2.5 rounded-full bg-white dark:bg-[#1B1E26] text-[#46464B] dark:text-gray-300 hover:text-[#191C1F] border border-[#E2E6ED] dark:border-white/10 transition-colors"
                        >
                          {copiedUpc ? (
                            <Check className="w-4 h-4 text-[#006E2F]" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                        {availablePoolItems.length > 1 && (
                          <div className="flex items-center gap-1 bg-white dark:bg-[#1B1E26] p-1 rounded-full border border-[#E2E6ED] dark:border-white/10">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedPoolIndex((prev) =>
                                  prev === 0 ? availablePoolItems.length - 1 : prev - 1
                                )
                              }
                              title="Previous Barcode in Queue"
                              className="p-1.5 rounded-full text-[#46464B] dark:text-gray-300 hover:bg-[#F2F4F8] dark:hover:bg-white/10 transition-colors"
                            >
                              <ChevronLeft className="w-4 h-4" />
                            </button>
                            <span className="px-2 font-mono-tabular text-xs font-bold text-[#191C1F] dark:text-white">
                              {selectedPoolIndex + 1}/{availablePoolItems.length}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedPoolIndex(
                                  (prev) => (prev + 1) % availablePoolItems.length
                                )
                              }
                              title="Next Barcode in Queue"
                              className="p-1.5 rounded-full text-[#46464B] dark:text-gray-300 hover:bg-[#F2F4F8] dark:hover:bg-white/10 transition-colors"
                            >
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="py-2 text-center">
                      <div className="text-xs font-bold text-[#191C1F] dark:text-white mb-1">
                        No Unused Barcodes in UPC Pool
                      </div>
                      <p className="text-xs text-[#76777C] mb-3">
                        Enter any 12-digit UPC barcode manually below to assign directly.
                      </p>
                      <button
                        type="button"
                        onClick={() => setUpcSource('manual')}
                        className="px-4 py-1.5 rounded-full bg-[#151821] text-white dark:bg-white dark:text-[#151821] text-xs font-semibold"
                      >
                        Enter 12-Digit UPC Manually
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* UPC Mode: Manual Entry */}
              {upcSource === 'manual' && (
                <div className="bg-[#F2F4F8] dark:bg-[#151821] rounded-[22px] p-4 border border-[#E2E6ED] dark:border-white/5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#76777C]">
                    <span>ENTER OR PASTE 12-DIGIT UPC BARCODE</span>
                    <span className="font-mono-tabular">
                      {manualUpcInput.trim().length}/12 digits
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      value={manualUpcInput}
                      onChange={(e) => setManualUpcInput(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="e.g. 019283746502"
                      maxLength={14}
                      className="w-full px-4 py-3 rounded-2xl bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 font-mono-tabular text-xl font-bold tracking-widest text-[#191C1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#151821]"
                    />
                    {manualUpcInput && (
                      <button
                        type="button"
                        onClick={handleCopyUpc}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-xl text-[#76777C] hover:text-[#191C1F]"
                      >
                        {copiedUpc ? <Check className="w-4 h-4 text-[#006E2F]" /> : <Copy className="w-4 h-4" />}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* UPC Mode: Reuse from Catalog */}
              {upcSource === 'catalog' && (
                <div className="bg-[#F2F4F8] dark:bg-[#151821] rounded-[22px] p-4 border border-[#E2E6ED] dark:border-white/5 space-y-2">
                  <label className="block text-[11px] font-semibold text-[#76777C]">
                    SELECT EXISTING PRODUCT TO REUSE BARCODE:
                  </label>
                  <select
                    value={selectedCatalogListingId}
                    onChange={(e) => {
                      setSelectedCatalogListingId(e.target.value);
                      const found = listings.find((l) => l.id === e.target.value);
                      if (found) {
                        setListingTitle(found.listingName);
                      }
                    }}
                    className="w-full bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 rounded-2xl px-4 py-3 text-xs font-semibold text-[#191C1F] dark:text-white focus:outline-none"
                  >
                    {listings.slice(0, 250).map((item) => (
                      <option key={item.id} value={item.id}>
                        UPC {item.upcCode} — {item.listingName} ({item.platform} {item.marketplace})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Step 2: Target Marketplace Channel Selection (Both, Amazon, Walmart) */}
            <div className="mb-5">
              <label className="block text-xs font-bold text-[#191C1F] dark:text-gray-200 mb-2">
                2. Target Marketplace Channel
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {/* Both Amazon & Walmart (User-Friendly Dual Channel) */}
                <button
                  type="button"
                  onClick={() => setTargetChannel('Both')}
                  className={`p-3.5 rounded-2xl border text-left transition-all relative ${
                    targetChannel === 'Both'
                      ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821] border-[#151821] shadow-md'
                      : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white border-[#E2E6ED] dark:border-white/10 hover:border-gray-400'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#FFAA2C]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6]" />
                      <span className="text-xs font-bold">Both (Amazon + Walmart)</span>
                    </div>
                    <Sparkles className="w-3.5 h-3.5 text-[#4AE176]" />
                  </div>
                  <div className="text-[11px] opacity-75">
                    1-Click: Reuses same UPC for both platforms
                  </div>
                </button>

                {/* Amazon Only */}
                <button
                  type="button"
                  onClick={() => setTargetChannel('Amazon')}
                  className={`p-3.5 rounded-2xl border text-left transition-all ${
                    targetChannel === 'Amazon'
                      ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821] border-[#151821] shadow-md'
                      : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white border-[#E2E6ED] dark:border-white/10 hover:border-gray-400'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#FFAA2C]" />
                    <span className="text-xs font-bold">Amazon Only</span>
                  </div>
                  <div className="text-[11px] opacity-75">
                    Save to Amazon Master Tab
                  </div>
                </button>

                {/* Walmart Only */}
                <button
                  type="button"
                  onClick={() => setTargetChannel('Walmart')}
                  className={`p-3.5 rounded-2xl border text-left transition-all ${
                    targetChannel === 'Walmart'
                      ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821] border-[#151821] shadow-md'
                      : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white border-[#E2E6ED] dark:border-white/10 hover:border-gray-400'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6]" />
                    <span className="text-xs font-bold">Walmart Only</span>
                  </div>
                  <div className="text-[11px] opacity-75">
                    Save to Walmart Catalog Tab
                  </div>
                </button>
              </div>
            </div>

            {/* Step 3: Product Details & Required Fields */}
            <div className="space-y-4 mb-5">
              {/* Product Title */}
              <div>
                <label className="block text-xs font-bold text-[#191C1F] dark:text-gray-200 mb-1.5">
                  3. Product Title <span className="text-[#BA1A1A]">*</span>
                </label>
                <input
                  type="text"
                  value={effectiveTitle}
                  onChange={(e) => setListingTitle(e.target.value)}
                  placeholder="e.g. Ergonomic Bamboo Laptop Riser Pro"
                  className="w-full px-4 py-3 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs sm:text-sm font-semibold text-[#191C1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#151821]"
                />
              </div>

              {/* Conditional Fields: Walmart SKU & Region (SKU ONLY for Walmart!) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(targetChannel === 'Walmart' || targetChannel === 'Both') ? (
                  <>
                    <div className="p-4 rounded-2xl bg-[#EFF6FF] dark:bg-[#1D4ED8]/10 border border-[#3B82F6]/30">
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-[#1D4ED8] dark:text-[#93C5FD]">
                          Walmart SKU <span className="text-[#BA1A1A]">*</span>
                        </label>
                        <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#93C5FD]">
                          Manual Entry
                        </span>
                      </div>
                      <input
                        type="text"
                        value={walmartSku}
                        onChange={(e) => setWalmartSku(e.target.value)}
                        placeholder="e.g. WMT-44019 or MY-CUSTOM-SKU"
                        className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-[#1B1E26] border border-[#3B82F6]/30 font-mono-tabular text-xs font-bold text-[#191C1F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
                      />
                      <div className="text-[11px] text-[#2563EB] dark:text-[#93C5FD]/80 mt-1">
                        Enter your custom Walmart SKU (required for Walmart only).
                      </div>
                    </div>

                    <div className="flex flex-col justify-between p-4 bg-[#F2F4F8] dark:bg-[#151821] rounded-2xl border border-[#E2E6ED] dark:border-white/5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#46464B] dark:text-gray-300 mb-2">
                        <Store className="w-4 h-4 text-[#76777C]" />
                        <span>Marketplace Country:</span>
                      </div>
                      <select
                        value={marketplace}
                        onChange={(e) => setMarketplace(e.target.value as MarketplaceCode)}
                        className="w-full bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 rounded-xl px-4 py-2 text-xs font-bold text-[#191C1F] dark:text-white focus:outline-none cursor-pointer"
                      >
                        {ALL_MARKETPLACES.map((mp) => (
                          <option key={mp} value={mp}>
                            {mp} ({mp === 'US' ? 'United States .com' : mp === 'CA' ? 'Canada .ca' : mp === 'UK' ? 'United Kingdom .co.uk' : mp === 'MX' ? 'Mexico .com.mx' : mp})
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                ) : (
                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 p-3.5 bg-[#F2F4F8] dark:bg-[#151821] rounded-2xl border border-[#E2E6ED] dark:border-white/5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#46464B] dark:text-gray-300">
                      <Store className="w-4 h-4 text-[#76777C]" />
                      <span>Marketplace Country:</span>
                    </div>
                    <select
                      value={marketplace}
                      onChange={(e) => setMarketplace(e.target.value as MarketplaceCode)}
                      className="bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 rounded-full px-4 py-1.5 text-xs font-bold text-[#191C1F] dark:text-white focus:outline-none cursor-pointer"
                    >
                      {ALL_MARKETPLACES.map((mp) => (
                        <option key={mp} value={mp}>
                          {mp} ({mp === 'US' ? 'United States .com' : mp === 'CA' ? 'Canada .ca' : mp === 'UK' ? 'United Kingdom .co.uk' : mp === 'MX' ? 'Mexico .com.mx' : mp})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Real-time Compliance Callout */}
            <div
              className={`text-xs px-4 py-2.5 rounded-2xl mb-2 flex items-center gap-2 ${
                conflictValidation.isValid
                  ? 'text-[#006E2F] dark:text-[#4AE176] bg-[#E8F8EE]/80 dark:bg-[#006E2F]/15 border border-[#22C55E]/30'
                  : 'text-[#BA1A1A] dark:text-[#FFB4A3] bg-[#FFDAD6]/60 dark:bg-[#BA1A1A]/20 border border-[#BA1A1A]/30 font-medium'
              }`}
            >
              {conflictValidation.isValid ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-[#22C55E]" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#BA1A1A]" />
              )}
              <span>{conflictValidation.message}</span>
            </div>
          </div>

          {/* Card Footer Actions */}
          <div className="mt-5 pt-4 border-t border-[#E2E6ED] dark:border-white/10 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
              <div className="flex items-center gap-2 text-[#46464B] dark:text-[#8A90A2]">
                <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
                <span>
                  Target:{' '}
                  <strong className="text-[#191C1F] dark:text-white">
                    {sheetConfig.sheetTitle}
                  </strong>
                </span>
              </div>
              <span className="hidden sm:inline text-gray-300 dark:text-white/20">&middot;</span>
              <div
                className={`flex items-center gap-1.5 font-semibold ${
                  isGoogleAuthorized
                    ? 'text-[#006E2F] dark:text-[#4AE176]'
                    : 'text-[#B45309] dark:text-[#FFAA2C]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isGoogleAuthorized ? 'bg-[#22C55E]' : 'bg-[#FFAA2C]'
                  }`}
                />
                <span>
                  {isGoogleAuthorized
                    ? 'Sheet Live Write Active'
                    : 'Google Sheet Write: Auth Required'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleResetForm}
                className="px-4 py-2.5 rounded-full text-xs font-semibold text-[#46464B] dark:text-gray-300 hover:bg-[#F2F4F8] dark:hover:bg-white/5 transition-colors whitespace-nowrap"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={handleAssignSubmit}
                className="flex items-center gap-2 px-6 py-3 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity shadow-sm whitespace-nowrap"
              >
                <CloudUpload className="w-4 h-4" />
                <span>
                  {targetChannel === 'Both'
                    ? 'Assign to Both Amazon & Walmart'
                    : `Assign & Save to ${targetChannel}`}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Right 4 Columns: UPC Batch Vitality & Channel Breakout */}
        <div className="lg:col-span-4 flex flex-col justify-between gap-6">
          <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs">
            <div className="flex items-center justify-between mb-4">
              <div className="text-sm font-bold text-[#191C1F] dark:text-white">
                UPC Batch Vitality
              </div>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]">
                GS1 Approved
              </span>
            </div>

            {/* Assigned Capacity Large Callout */}
            <div className="bg-[#F2F4F8] dark:bg-[#151821] rounded-[22px] p-5 text-center border border-[#E2E6ED] dark:border-white/5">
              <div className="font-mono-tabular text-[38px] font-extrabold text-[#191C1F] dark:text-white leading-none">
                {assignedPct}.0%
              </div>
              <div className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-1.5">
                Assigned Pool Capacity
              </div>

              {/* Multi-hue gradient bar */}
              <div className="w-full h-2.5 bg-[#E0E2E6] dark:bg-white/10 rounded-full overflow-hidden mt-4">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#FFAA2C] via-[#45E07D] to-[#006E2F]"
                  style={{ width: `${assignedPct}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-xs font-mono-tabular mt-3">
                <span className="text-[#76777C] dark:text-[#8A90A2]">
                  {totalAssignedCount.toLocaleString()} Used
                </span>
                <span className="font-bold text-[#191C1F] dark:text-white">
                  {unusedPoolCount.toLocaleString()} Left
                </span>
              </div>
            </div>

            {/* Channel Breakout */}
            <div className="mt-5">
              <div className="text-[11px] font-bold tracking-wider uppercase text-[#76777C] dark:text-[#8A90A2] mb-3">
                CHANNEL BREAKOUT
              </div>

              <div className="space-y-2.5">
                <div className="bg-[#F2F4F8] dark:bg-[#151821] rounded-2xl p-3.5 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#FFAA2C] shrink-0" />
                    <span className="text-xs font-semibold text-[#191C1F] dark:text-white">
                      Amazon Marketplace
                    </span>
                  </div>
                  <div className="text-xs font-mono-tabular font-bold text-[#191C1F] dark:text-white">
                    {amazonCount.toLocaleString()} UPCs ({amazonSharePct}%)
                  </div>
                </div>

                <div className="bg-[#F2F4F8] dark:bg-[#151821] rounded-2xl p-3.5 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6] shrink-0" />
                    <span className="text-xs font-semibold text-[#191C1F] dark:text-white">
                      Walmart Marketplace
                    </span>
                  </div>
                  <div className="text-xs font-mono-tabular font-bold text-[#191C1F] dark:text-white">
                    {walmartCount.toLocaleString()} UPCs ({walmartSharePct}%)
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Available UPC Queue (From Linked Google Sheet 'UPC' tab) */}
          <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Barcode className="w-4 h-4 text-[#006E2F] dark:text-[#4AE176]" />
                <div className="text-sm font-bold text-[#191C1F] dark:text-white">
                  Available UPC Queue
                </div>
              </div>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]">
                {availablePoolItems.length.toLocaleString()} in Sheet
              </span>
            </div>

            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mb-2.5">
              Live unassigned codes read directly from Google Sheet <strong>'UPC'</strong> tab. Once allocated, only that barcode&apos;s Status cell is marked <strong>Assigned</strong> and the new listing row is appended.
            </p>

            {availablePoolItems.length > 20 && (
              <div className="relative mb-2.5">
                <Search className="w-3.5 h-3.5 text-[#76777C] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={queueSearch}
                  onChange={(e) => {
                    setQueueSearch(e.target.value);
                    setQueueDisplayLimit(50);
                  }}
                  placeholder={`Filter ${availablePoolItems.length.toLocaleString()} queued UPCs...`}
                  className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs text-[#191C1F] dark:text-white placeholder-[#76777C] focus:outline-none"
                />
                {queueSearch && (
                  <button
                    type="button"
                    onClick={() => setQueueSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#76777C] hover:text-[#191C1F]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {availablePoolItems.length > 0 ? (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {visibleQueueItems.map(({ item, originalIndex: idx }) => {
                  const isSelected = upcSource === 'pool' && currentUpcCode === item.upcCode;
                  return (
                    <div
                      key={`${item.id || item.upcCode}_${idx}`}
                      onClick={() => {
                        setUpcSource('pool');
                        setSelectedPoolIndex(idx);
                      }}
                      className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between ${
                        isSelected
                          ? 'bg-[#E8F8EE] dark:bg-[#006E2F]/20 border-[#22C55E]/50 shadow-xs'
                          : 'bg-[#F2F4F8] dark:bg-[#151821] border-[#E2E6ED] dark:border-white/5 hover:border-[#151821]/30 dark:hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            isSelected
                              ? 'bg-[#22C55E] text-white'
                              : idx === 0
                              ? 'bg-[#151821] text-white dark:bg-white dark:text-[#151821]'
                              : 'bg-[#E2E6ED] dark:bg-white/10 text-[#76777C] dark:text-gray-300'
                          }`}
                        >
                          {idx === 0 ? 'Next Up' : `#${idx + 1}`}
                        </span>
                        <div>
                          <div className="font-mono-tabular text-sm font-bold tracking-wider text-[#191C1F] dark:text-white">
                            {item.upcCode}
                          </div>
                          <div className="text-[10px] text-[#76777C] dark:text-[#8A90A2]">
                            {item.batchNotes || 'UPC Sheet Tab'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {isSelected ? (
                          <span className="flex items-center gap-1 text-[11px] font-bold text-[#006E2F] dark:text-[#4AE176]">
                            <Check className="w-3.5 h-3.5" />
                            Active
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-white dark:bg-[#1B1E26] text-[#46464B] dark:text-gray-200 border border-[#E2E6ED] dark:border-white/10 hover:bg-[#151821] hover:text-white transition-colors"
                          >
                            Use This
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {indexedQueueItems.length > queueDisplayLimit && (
                  <button
                    type="button"
                    onClick={() => setQueueDisplayLimit((prev) => prev + 100)}
                    className="w-full py-2 rounded-xl bg-[#F2F4F8] dark:bg-[#151821] hover:bg-[#E2E6ED] dark:hover:bg-white/10 text-xs font-bold text-[#191C1F] dark:text-white transition-colors"
                  >
                    Show More ({Math.min(queueDisplayLimit, indexedQueueItems.length).toLocaleString()} of{' '}
                    {indexedQueueItems.length.toLocaleString()} shown)
                  </button>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[#F2F4F8] dark:bg-[#151821] text-center text-xs text-[#76777C] dark:text-[#8A90A2]">
                No available UPC codes in the sheet. Add more barcodes to your Google Sheet <strong>'UPC'</strong> tab (Column A) to replenish the queue.
              </div>
            )}
          </div>

          {/* Sync Status Pod */}
          <div className="rounded-2xl p-4 bg-[#E8F8EE]/80 dark:bg-[#006E2F]/15 border border-[#22C55E]/30 flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-[#22C55E]/20 text-[#006E2F] dark:text-[#4AE176] flex items-center justify-center shrink-0">
              <RefreshCw className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-[#006E2F] dark:text-[#4AE176]">
                {isSheetConnected
                  ? 'Google Sheet Sync Active'
                  : 'Awaiting Google Sheet Link'}
              </div>
              <div className="text-[11px] text-[#005321] dark:text-gray-300">
                {isSheetConnected
                  ? `Connected to ${sheetConfig.sheetTitle}`
                  : 'Go to Sheet Settings to paste your sheet link'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4 KPI Metric Strip (100% Real Synced Counts) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10">
          <div className="flex items-center justify-between text-xs text-[#76777C] dark:text-[#8A90A2]">
            <span>Total Assigned</span>
            <BarChart3 className="w-4 h-4" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-[28px] font-bold text-[#191C1F] dark:text-white">
              {totalAssignedCount.toLocaleString()}
            </span>
            <span className="text-xs font-semibold text-[#006E2F] dark:text-[#4AE176]">
              Synced
            </span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <div className="flex-1 h-1.5 bg-[#ECEEF2] dark:bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#22C55E] rounded-full"
                style={{ width: `${assignedPct}%` }}
              />
            </div>
            <span className="text-[11px] font-mono-tabular text-[#76777C]">
              {assignedPct}%
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10">
          <div className="flex items-center justify-between text-xs text-[#76777C] dark:text-[#8A90A2]">
            <span>Unused UPC Pool</span>
            <Hourglass className="w-4 h-4" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-[28px] font-bold text-[#191C1F] dark:text-white">
              {unusedPoolCount.toLocaleString()}
            </span>
            <span className="text-xs font-medium text-[#76777C]">Available</span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <div className="flex-1 h-1.5 bg-[#ECEEF2] dark:bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#FF6B4A] rounded-full"
                style={{
                  width: `${
                    totalPoolCapacity > 0
                      ? Math.round((unusedPoolCount / totalPoolCapacity) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            <span className="text-[11px] font-mono-tabular text-[#76777C]">
              {totalPoolCapacity > 0
                ? `${Math.round((unusedPoolCount / totalPoolCapacity) * 100)}%`
                : '0%'}
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10">
          <div className="flex items-center justify-between text-xs text-[#76777C] dark:text-[#8A90A2]">
            <span>Amazon Listings</span>
            <Layers className="w-4 h-4 text-[#FFAA2C]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-[28px] font-bold text-[#191C1F] dark:text-white">
              {amazonCount.toLocaleString()}
            </span>
            <span className="text-xs font-semibold text-[#006E2F] dark:text-[#4AE176]">
              Amazon Tab
            </span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <div className="flex-1 h-1.5 bg-[#ECEEF2] dark:bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#FFAA2C] rounded-full"
                style={{ width: `${amazonSharePct}%` }}
              />
            </div>
            <span className="text-[11px] font-mono-tabular text-[#76777C]">
              {amazonSharePct}%
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10">
          <div className="flex items-center justify-between text-xs text-[#76777C] dark:text-[#8A90A2]">
            <span>Walmart SKUs</span>
            <Boxes className="w-4 h-4 text-[#3B82F6]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-tabular text-[28px] font-bold text-[#191C1F] dark:text-white">
              {walmartCount.toLocaleString()}
            </span>
            <span className="text-xs font-semibold text-[#3B82F6]">Walmart Tab</span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <div className="flex-1 h-1.5 bg-[#ECEEF2] dark:bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#3B82F6] rounded-full"
                style={{ width: `${walmartSharePct}%` }}
              />
            </div>
            <span className="text-[11px] font-mono-tabular text-[#76777C]">
              {walmartSharePct}%
            </span>
          </div>
        </div>
      </div>

      {/* Live Synced Sheet Allocations Table */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-[#191C1F] dark:text-white">
                Live Synced Sheet Allocations
              </h3>
              <span className="text-[11px] font-mono-tabular font-semibold px-2.5 py-0.5 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176]">
                5 Headers: UPC | Product Name | Country | SKU | Date
              </span>
            </div>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2] mt-0.5">
              SKU is only applicable for Walmart UPC codes. Real-time catalog rows from your linked Google Sheet.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isSheetConnected && (
              <button
                type="button"
                onClick={handleAddHeadersToSheet}
                disabled={isAddingHeaders}
                title="Writes standard headers (UPC | Product Name | Country | SKU | Date) to row 1 of Amazon and Walmart tabs"
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity disabled:opacity-50 whitespace-nowrap shadow-xs"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>
                  {isAddingHeaders ? 'Writing Headers...' : 'Sync Standard Headers to Sheet'}
                </span>
              </button>
            )}

            <div className="flex items-center bg-[#F2F4F8] dark:bg-[#151821] p-1 rounded-full border border-[#E2E6ED] dark:border-white/5">
              {(['ALL', 'Amazon', 'Walmart'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setTableFilter(tab);
                    setCurrentPage(1);
                  }}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                    tableFilter === tab
                      ? 'bg-white dark:bg-[#1B1E26] text-[#191C1F] dark:text-white shadow-xs'
                      : 'text-[#76777C] dark:text-[#8A90A2]'
                  }`}
                >
                  {tab === 'ALL' ? `All (${listings.length})` : tab}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E6ED] dark:border-white/10 text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
                <th className="py-3 px-3">UPC</th>
                <th className="py-3 px-3">Product Name</th>
                <th className="py-3 px-3">Country</th>
                <th className="py-3 px-3">SKU (Walmart Only)</th>
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6ED]/60 dark:divide-white/5 text-xs">
              {paginatedListings.map((row) => (
                <tr
                  key={row.id}
                  className="hover:bg-[#F7F9FD] dark:hover:bg-white/5 transition-colors"
                >
                  <td className="py-3.5 px-3 font-mono-tabular font-bold text-[#191C1F] dark:text-white">
                    {row.upcCode}
                  </td>
                  <td className="py-3.5 px-3 font-medium text-[#191C1F] dark:text-gray-200 max-w-[280px] truncate">
                    {row.listingName}
                  </td>
                  <td className="py-3.5 px-3">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold ${
                        row.platform === 'Amazon'
                          ? 'text-[#B45309] dark:text-[#FFAA2C]'
                          : 'text-[#1D4ED8] dark:text-[#60A5FA]'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          row.platform === 'Amazon' ? 'bg-[#FFAA2C]' : 'bg-[#3B82F6]'
                        }`}
                      />
                      <span>{row.platform}</span>
                      <span aria-hidden="true">&middot;</span>
                      <span className="font-bold">{row.marketplace}</span>
                    </span>
                  </td>
                  <td className="py-3.5 px-3 font-mono-tabular">
                    {row.platform === 'Walmart' && row.sku && row.sku !== '-' ? (
                      <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#EFF6FF] dark:bg-[#1D4ED8]/20 text-[#1D4ED8] dark:text-[#93C5FD] font-bold text-xs border border-[#3B82F6]/30">
                        {row.sku}
                      </span>
                    ) : (
                      <span className="text-[#9CA3AF] dark:text-[#6B7280] text-xs italic">
                        —
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 px-3 font-mono-tabular text-[#46464B] dark:text-gray-300">
                    {row.dateAssigned}
                  </td>
                  <td className="py-3.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => openEditModal(row)}
                      title="Edit Listing Row"
                      className="p-1.5 rounded-lg text-[#76777C] hover:text-[#191C1F] dark:hover:text-white hover:bg-[#ECEEF2] dark:hover:bg-white/10 transition-colors"
                    >
                      <SquarePen className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
              {paginatedListings.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="py-8 text-center text-xs text-[#76777C] dark:text-[#8A90A2]"
                  >
                    {isSheetConnected
                      ? "No matching allocations found in the connected Google Sheet. Enter a UPC above to append to 'Amazon' or 'Walmart' tabs."
                      : 'No Google Sheet connected yet. Go to Sheet Settings and paste your Google Sheet link to sync live rows.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        <div className="pt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#76777C] dark:text-[#8A90A2]">
          <span>
            Showing{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {filteredListings.length > 0 ? (currentPage - 1) * pageSize + 1 : 0}
            </strong>{' '}
            to{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {Math.min(currentPage * pageSize, filteredListings.length)}
            </strong>{' '}
            of{' '}
            <strong className="text-[#191C1F] dark:text-white">
              {filteredListings.length}
            </strong>{' '}
            records
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white font-semibold disabled:opacity-30 hover:bg-[#E0E2E6] transition-colors"
            >
              Previous
            </button>
            <span className="px-2 font-mono-tabular font-bold text-[#191C1F] dark:text-white">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white font-semibold disabled:opacity-30 hover:bg-[#E0E2E6] transition-colors"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Edit Listing Modal */}
      {editingListing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] max-w-lg w-full p-6 border border-[#E2E6ED] dark:border-white/10 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E6ED] dark:border-white/10">
              <div>
                <h3 className="text-base font-bold text-[#191C1F] dark:text-white">
                  Edit {editingListing.platform} Listing Row {editingListing.sheetRow}
                </h3>
                <p className="text-xs text-[#76777C]">
                  UPC: {editingListing.upcCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingListing(null)}
                className="p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4 text-[#76777C]" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#191C1F] dark:text-gray-200 mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs font-semibold text-[#191C1F] dark:text-white"
                />
              </div>

              {editingListing.platform === 'Walmart' ? (
                <div>
                  <label className="block text-xs font-semibold text-[#191C1F] dark:text-gray-200 mb-1">
                    Walmart SKU (Manual)
                  </label>
                  <input
                    type="text"
                    value={editSku}
                    onChange={(e) => setEditSku(e.target.value)}
                    placeholder="e.g. WMT-ITEM-1002"
                    className="w-full px-4 py-2.5 rounded-xl bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 font-mono-tabular text-xs font-bold text-[#191C1F] dark:text-white"
                  />
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-[#F7F9FD] dark:bg-white/5 border border-[#E2E6ED] dark:border-white/10 text-xs text-[#76777C] dark:text-[#8A90A2]">
                  <span className="font-semibold text-[#191C1F] dark:text-white">SKU:</span> Not applicable for Amazon listings (only Walmart uses manual SKU).
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#191C1F] dark:text-gray-200 mb-1">
                    Marketplace Region
                  </label>
                  <select
                    value={editMarketplace}
                    onChange={(e) => setEditMarketplace(e.target.value as MarketplaceCode)}
                    className="w-full px-3 py-2 rounded-xl bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs font-semibold"
                  >
                    {ALL_MARKETPLACES.map((mp) => (
                      <option key={mp} value={mp}>
                        {mp}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#191C1F] dark:text-gray-200 mb-1">
                    Listing Status
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as 'Active' | 'Blocked' | 'Flagged')}
                    className="w-full px-3 py-2 rounded-xl bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs font-semibold"
                  >
                    <option value="Active">Active</option>
                    <option value="Flagged">Flagged</option>
                    <option value="Blocked">Blocked</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E2E6ED] dark:border-white/10">
              <button
                type="button"
                onClick={() => setEditingListing(null)}
                className="px-4 py-2 rounded-full text-xs font-semibold text-[#76777C] hover:bg-gray-100 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEditedListing}
                className="px-5 py-2 rounded-full bg-[#151821] text-white dark:bg-white dark:text-[#151821] text-xs font-bold hover:opacity-90"
              >
                Save Changes to Sheet
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
