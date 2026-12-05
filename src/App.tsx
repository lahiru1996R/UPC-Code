/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { User } from 'firebase/auth';
import {
  CheckCircle2,
  AlertTriangle,
  Eye,
  LogIn,
  Lock,
  ShieldCheck,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import {
  initAuth,
  googleSignIn,
  logout,
  hasValidAccessToken,
  subscribeAccessTokenChange,
} from './firebase';
import {
  NavSection,
  UserPermission,
  SheetConfig,
  UpcPoolItem,
  MarketplaceListing,
  AuditLogEntry,
  PendingConfirmation,
} from './types';
import {
  WORKSPACE_ID,
  INITIAL_SUPER_ADMIN_EMAIL,
  INITIAL_SHEET_CONFIG,
  INITIAL_POOL_ITEMS,
  INITIAL_LISTINGS,
  INITIAL_TEAM_PERMISSIONS,
  INITIAL_AUDIT_LOGS,
  subscribeLocalStore,
  getLocalStoreSnapshot,
  authorizeAndBootstrapUser,
  fetchAllTeamPermissions,
  applyLivePulledSheetData,
  sortPoolItemsBySheetRow,
  hydrateSheetConfigFromServerCache,
  detectCatalogConflicts,
} from './services/catalogRepository';
import {
  pullFullCatalogFromGoogleSheet,
  buildBarcodeLookupSet,
  isBarcodeInLookupSet,
} from './services/googleSheetsService';
import { Sidebar } from './components/Sidebar';
import { ConfirmationModal } from './components/ConfirmationModal';
import { AssignUpcView } from './components/AssignUpcView';
import { DuplicatesAuditView } from './components/DuplicatesAuditView';
import { SheetSettingsView } from './components/SheetSettingsView';
import { PeopleRolesView } from './components/PeopleRolesView';
import {
  SummaryView,
  InventoryView,
  SupportView,
} from './components/InventoryAndSummaryViews';

const AUTO_SYNC_INTERVAL_SEC = 60; // 1 minute read-only auto-sync

function formatSyncCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const DEFAULT_PREVIEW_ADMIN: UserPermission = {
  id: 'preview_super_admin',
  workspaceId: WORKSPACE_ID,
  googleEmail: INITIAL_SUPER_ADMIN_EMAIL.toLowerCase(),
  fullName: 'Catalog Administrator',
  avatarUrl: '',
  role: 'Admin',
  status: 'Active',
  addedBy: INITIAL_SUPER_ADMIN_EMAIL.toLowerCase(),
  addedByUid: 'preview_admin',
  dateAdded: new Date().toISOString().split('T')[0],
};

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [hasSheetsToken, setHasSheetsToken] = useState<boolean>(() =>
    hasValidAccessToken()
  );
  const [syncCountdownSec, setSyncCountdownSec] = useState<number>(AUTO_SYNC_INTERVAL_SEC);
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [justSynced, setJustSynced] = useState<boolean>(false);
  const isSyncInFlightRef = useRef<boolean>(false);
  const lastSyncEpochRef = useRef<number>(0);
  const latestSyncContextRef = useRef<{
    role: string;
    simulateCatalogMember: boolean;
    listings: MarketplaceListing[];
    poolCount: number;
  }>({
    role: 'Admin',
    simulateCatalogMember: false,
    listings: [],
    poolCount: 0,
  });

  useEffect(() => {
    setHasSheetsToken(hasValidAccessToken());
    return subscribeAccessTokenChange((valid) => {
      setHasSheetsToken(valid);
    });
  }, []);

  // RBAC state (checked via frontend allowlist, Firebase Auth custom claims, and Google Sheet Users_Permissions tab)
  const [userPermission, setUserPermission] = useState<UserPermission>(
    DEFAULT_PREVIEW_ADMIN
  );
  const [simulateCatalogMember, setSimulateCatalogMember] = useState(false);

  // Navigation & Theme
  const [activeSection, setActiveSection] = useState<NavSection>('settings');
  const [darkMode, setDarkMode] = useState(false);

  // Global Search & Channel Filter for Assign UPC screen
  const [searchQuery, setSearchQuery] = useState('');
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'Amazon' | 'Walmart'>('ALL');

  // Pure in-memory catalog state (Google Sheets is the single source of truth; zero Firestore)
  const [sheetConfig, setSheetConfig] = useState<SheetConfig>(INITIAL_SHEET_CONFIG);
  const [poolItems, setPoolItems] = useState<UpcPoolItem[]>(INITIAL_POOL_ITEMS);
  const [listings, setListings] = useState<MarketplaceListing[]>(INITIAL_LISTINGS);
  const [teamPermissions, setTeamPermissions] = useState<UserPermission[]>(
    INITIAL_TEAM_PERMISSIONS
  );
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(INITIAL_AUDIT_LOGS);

  // Mandatory Workspace Confirmation Modal & Toast
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingConfirmation | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'error';
  } | null>(null);

  const showToast = useCallback(
    (message: string, type: 'success' | 'error' = 'success') => {
      setToast({ message, type });
      setTimeout(() => {
        setToast((prev) => (prev?.message === message ? null : prev));
      }, 4500);
    },
    []
  );

  // Sync dark mode class on <html>
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  // Subscribe to local in-memory store & hydrate connected sheet ID from server cache if needed
  useEffect(() => {
    const unsub = subscribeLocalStore(() => {
      const snap = getLocalStoreSnapshot();
      setSheetConfig({ ...snap.sheetConfig });
      setPoolItems([...snap.poolItems]);
      setListings([...snap.listings]);
      setTeamPermissions([...snap.teamPermissions]);
      setAuditLogs([...snap.auditLogs]);
    });

    const currentSheetId = getLocalStoreSnapshot().sheetConfig.spreadsheetId;
    if (
      !currentSheetId ||
      currentSheetId === '11xa4tX4Xxrg2tB0Ns_j_6sEOuzB7p95BsyMp6QAiIEY'
    ) {
      hydrateSheetConfigFromServerCache().catch(() => {});
    }

    return () => unsub();
  }, []);

  // Listen to Firebase Auth State (Authentication ONLY — zero Firestore)
  useEffect(() => {
    const unsubscribe = initAuth(
      async (user) => {
        try {
          const authCheck = await authorizeAndBootstrapUser(user);
          if (!authCheck.authorized) {
            await logout();
            setCurrentUser(null);
            showToast(
              authCheck.denialReason ||
                'Access Denied: Your Google account has not been authorized by an Administrator.',
              'error'
            );
            return;
          }
          setCurrentUser(user);
          if (authCheck.permission) {
            setUserPermission(authCheck.permission);
            if (authCheck.permission.role !== 'Admin') {
              setActiveSection((prev) =>
                prev === 'settings' || prev === 'people' ? 'assign' : prev
              );
            }
          }
        } catch (err) {
          console.warn('Auth verification error:', err);
          await logout();
          setCurrentUser(null);
        }
      },
      () => {
        setCurrentUser(null);
        setUserPermission(DEFAULT_PREVIEW_ADMIN);
      }
    );
    return () => unsubscribe();
  }, [showToast]);

  const loadAdminPermissionsList = useCallback(async () => {
    try {
      const allPerms = await fetchAllTeamPermissions();
      setTeamPermissions(allPerms);
    } catch (err) {
      console.warn('Error loading team permissions:', err);
    }
  }, []);

  latestSyncContextRef.current = {
    role: userPermission.role,
    simulateCatalogMember,
    listings,
    poolCount: poolItems.length,
  };

  /**
   * Read-only live sync from Google Sheets API directly into browser React memory.
   * Guarded by isSyncInFlightRef so requests strictly serialize and never overlap.
   */
  const runLiveSheetSync = useCallback(
    async (isManual: boolean = false) => {
      const activeSheetId = sheetConfig.spreadsheetId?.trim();
      if (
        !activeSheetId ||
        activeSheetId === '1h9_kxM82xQ_AmazonWalmartCatalog' ||
        sheetConfig.status !== 'Connected & Syncing (Live)'
      ) {
        if (isManual) {
          showToast('Please connect a Google Sheet first in Sheet Settings.', 'error');
        }
        return;
      }

      if (isSyncInFlightRef.current) return;
      isSyncInFlightRef.current = true;
      setSyncState('syncing');

      const {
        role: currentRole,
        simulateCatalogMember: isSimulatingMember,
        listings: currentListings,
        poolCount: currentPoolCount,
      } = latestSyncContextRef.current;

      try {
        const res = await pullFullCatalogFromGoogleSheet(activeSheetId);
        if (res.accessible) {
          const outcome = await applyLivePulledSheetData(res);
          const timeLabel = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          lastSyncEpochRef.current = Date.now();
          setLastSyncedAt(timeLabel);
          setSyncState('synced');
          setJustSynced(true);
          setTimeout(() => setJustSynced(false), 5000);

          if (isManual) {
            showToast(
              outcome.conflictsCount > 0
                ? `Synced Google Sheet (${outcome.poolCount.toLocaleString()} pool, ${outcome.listingsCount.toLocaleString()} listings) — ${outcome.conflictsCount} duplicate issue(s) detected!`
                : `Synced Google Sheet (${outcome.poolCount.toLocaleString()} pool, ${outcome.listingsCount.toLocaleString()} listings) — 0 duplicates!`,
              outcome.conflictsCount > 0 ? 'error' : 'success'
            );
          } else if (outcome.changed) {
            showToast(
              outcome.conflictsCount > 0
                ? `Auto-Synced: Google Sheet changes detected (${outcome.conflictsCount} duplicate issue(s) found)!`
                : `Auto-Synced: Pulled live Google Sheet updates (${outcome.poolCount.toLocaleString()} pool, ${outcome.listingsCount.toLocaleString()} listings).`,
              outcome.conflictsCount > 0 ? 'error' : 'success'
            );
          }
        } else if (currentRole !== 'Admin' || isSimulatingMember) {
          const timeLabel = new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          lastSyncEpochRef.current = Date.now();
          setLastSyncedAt(timeLabel);
          setSyncState('synced');
          setJustSynced(true);
          setTimeout(() => setJustSynced(false), 5000);

          if (isManual) {
            const conflictsCount = detectCatalogConflicts(currentListings).length;
            showToast(
              conflictsCount > 0
                ? `Synced live catalog (${currentListings.length.toLocaleString()} listings) — ${conflictsCount} duplicate issue(s) active.`
                : `Synced live catalog (${currentPoolCount.toLocaleString()} pool, ${currentListings.length.toLocaleString()} listings).`,
              conflictsCount > 0 ? 'error' : 'success'
            );
          }
        } else {
          setSyncState('error');
          if (isManual) {
            showToast(res.errorMessage || 'Failed to sync Google Sheet', 'error');
          }
        }
      } catch (err) {
        console.warn('Live Google Sheet sync error:', err);
        setSyncState('error');
        if (isManual) {
          showToast(
            err instanceof Error ? err.message : 'Failed to sync Google Sheet',
            'error'
          );
        }
      } finally {
        // Strictly release lock and reset the 1-minute countdown ONLY after this request completes
        isSyncInFlightRef.current = false;
        setSyncCountdownSec(AUTO_SYNC_INTERVAL_SEC);
      }
    },
    [sheetConfig.spreadsheetId, sheetConfig.status, showToast]
  );

  // Safe 1-Minute Read-Only Auto-Sync:
  // Sequential scheduling guarantees a new sync NEVER starts before the previous one finishes.
  useEffect(() => {
    const activeSheetId = sheetConfig.spreadsheetId?.trim();
    if (
      !activeSheetId ||
      activeSheetId === '1h9_kxM82xQ_AmazonWalmartCatalog' ||
      sheetConfig.status !== 'Connected & Syncing (Live)'
    ) {
      setSyncState('idle');
      setSyncCountdownSec(AUTO_SYNC_INTERVAL_SEC);
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let remainingSec = AUTO_SYNC_INTERVAL_SEC;

    const scheduleNextTick = () => {
      if (cancelled) return;
      timerId = setTimeout(async () => {
        if (cancelled) return;
        if (isSyncInFlightRef.current) {
          scheduleNextTick();
          return;
        }
        remainingSec -= 1;
        if (remainingSec <= 0) {
          setSyncCountdownSec(0);
          await runLiveSheetSync(false);
          remainingSec = AUTO_SYNC_INTERVAL_SEC;
          if (!cancelled) {
            setSyncCountdownSec(AUTO_SYNC_INTERVAL_SEC);
            scheduleNextTick();
          }
        } else {
          setSyncCountdownSec(remainingSec);
          scheduleNextTick();
        }
      }, 1000);
    };

    // Immediate read-only pull on connection/mount, then start sequential 60s countdown after completion
    (async () => {
      await runLiveSheetSync(false);
      remainingSec = AUTO_SYNC_INTERVAL_SEC;
      if (!cancelled) {
        setSyncCountdownSec(AUTO_SYNC_INTERVAL_SEC);
        scheduleNextTick();
      }
    })();

    const handleVisibilityOrFocus = () => {
      if (
        document.visibilityState === 'visible' &&
        !isSyncInFlightRef.current &&
        Date.now() - lastSyncEpochRef.current >= 30000
      ) {
        runLiveSheetSync(false).then(() => {
          remainingSec = AUTO_SYNC_INTERVAL_SEC;
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [sheetConfig.spreadsheetId, sheetConfig.status, runLiveSheetSync]);

  const handleGoogleLogin = async () => {
    setIsSigningIn(true);
    try {
      const { user } = await googleSignIn();
      const authCheck = await authorizeAndBootstrapUser(user);
      if (!authCheck.authorized) {
        await logout();
        setCurrentUser(null);
        showToast(
          authCheck.denialReason ||
            'Access Denied: Your Google account has not been authorized by an Administrator.',
          'error'
        );
        return;
      }
      setCurrentUser(user);
      if (authCheck.permission) {
        setUserPermission(authCheck.permission);
        if (authCheck.permission.role !== 'Admin') {
          setActiveSection((prev) =>
            prev === 'settings' || prev === 'people' ? 'assign' : prev
          );
        }
      }

      // Strictly read-only pull of the connected Google Sheet on login (never overwrites sheet)
      const activeSheetId =
        sheetConfig.spreadsheetId ||
        (await hydrateSheetConfigFromServerCache())?.spreadsheetId;
      if (activeSheetId) {
        const res = await pullFullCatalogFromGoogleSheet(activeSheetId);
        if (res.accessible) {
          await applyLivePulledSheetData(res);
        }
      }

      showToast(
        `Signed in as ${user.email} — Google Sheets direct API active!`,
        'success'
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (
        errMsg.includes('access_denied') ||
        errMsg.includes('403') ||
        errMsg.includes('unverified')
      ) {
        showToast(
          'Google Auth 403: Add this email to "Test Users" in Google Cloud Console > OAuth Consent Screen.',
          'error'
        );
      } else if (errMsg.includes('popup-blocked')) {
        showToast(
          'Browser blocked the Google Sign-In popup. Please allow popups for this site and click again.',
          'error'
        );
      } else {
        showToast(
          errMsg.includes('popup-closed-by-user') || errMsg.includes('closed')
            ? 'Google Sign-In cancelled.'
            : `Google Sign-In Error: ${errMsg}`,
          'error'
        );
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    if (currentUser) {
      await logout();
      setCurrentUser(null);
      setUserPermission(DEFAULT_PREVIEW_ADMIN);
      showToast('Signed out of Google account.', 'success');
    }
  };

  const handleManualRefreshSheet = async () => {
    await runLiveSheetSync(true);
  };

  const effectivePermission: UserPermission = {
    ...userPermission,
    role: simulateCatalogMember ? 'Catalog Member' : userPermission.role,
  };

  const activePoolItems = useMemo(() => {
    const assignedLookupSet = buildBarcodeLookupSet(listings.map((l) => l.upcCode));
    return sortPoolItemsBySheetRow(
      poolItems.filter(
        (p) =>
          p.status !== 'Assigned' &&
          !isBarcodeInLookupSet(p.upcCode, assignedLookupSet)
      )
    );
  }, [poolItems, listings]);

  const handleSelectSection = (section: NavSection) => {
    if (
      effectivePermission.role !== 'Admin' &&
      (section === 'settings' || section === 'people')
    ) {
      showToast(
        'Access Restricted: Only Administrators can access Sheet Settings and People & Roles.',
        'error'
      );
      return;
    }
    setActiveSection(section);
  };

  return (
    <div className="min-h-screen bg-[#EEF0F4] dark:bg-[#0D0F14] text-[#191C1F] dark:text-white p-4">
      {!currentUser ? (
        /* Google Account Auth Gateway Screen */
        <div className="min-h-[90vh] flex flex-col items-center justify-center max-w-xl mx-auto px-4 py-12 text-center">
          <div className="w-16 h-16 rounded-3xl bg-[#006E2F] text-white flex items-center justify-center shadow-xl mb-6">
            <Lock className="w-8 h-8 text-white" />
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176] text-xs font-bold mb-4 border border-[#22C55E]/30">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Google OAuth &amp; RBAC Access Control</span>
          </div>

          <h1 className="text-3xl font-extrabold tracking-tight text-[#191C1F] dark:text-white mb-3">
            UPC Flow &middot; Enterprise Security
          </h1>

          <p className="text-sm text-[#46464B] dark:text-[#8A90A2] mb-8 leading-relaxed max-w-md">
            Catalog details, barcode pool reserves, and cross-channel listings are protected. Please sign in with your authorized <strong>Google Account</strong> to access the catalog.
          </p>

          <div className="w-full bg-white dark:bg-[#1B1E26] rounded-3xl p-6 border border-[#E2E6ED] dark:border-white/10 shadow-lg mb-8 space-y-4">
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={isSigningIn}
              className="w-full flex items-center justify-center gap-3 px-6 py-4 rounded-2xl bg-[#006E2F] hover:bg-[#005825] text-white font-bold text-sm transition-all shadow-md active:scale-[0.99] disabled:opacity-75"
            >
              <LogIn className="w-5 h-5" />
              <span>
                {isSigningIn ? 'Signing in with Google...' : 'Sign in with Google Account'}
              </span>
            </button>

            <div className="pt-2 text-xs text-[#76777C] dark:text-[#8A90A2] flex items-center justify-center gap-2">
              <KeyRound className="w-3.5 h-3.5 text-[#006E2F] dark:text-[#4AE176]" />
              <span>Admins get full edit control &middot; Members receive Read-Only access</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full text-left">
            <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/5">
              <div className="text-xs font-bold text-[#191C1F] dark:text-white mb-0.5">
                Protected Barcodes
              </div>
              <div className="text-[11px] text-[#76777C] dark:text-[#8A90A2]">
                UPC pool hidden until Google authentication
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/5">
              <div className="text-xs font-bold text-[#191C1F] dark:text-white mb-0.5">
                Role Permissions
              </div>
              <div className="text-[11px] text-[#76777C] dark:text-[#8A90A2]">
                Only authorized admins can edit or assign UPCs
              </div>
            </div>
            <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/5">
              <div className="text-xs font-bold text-[#191C1F] dark:text-white mb-0.5">
                Direct Sheet Sync
              </div>
              <div className="text-[11px] text-[#76777C] dark:text-[#8A90A2]">
                Google Sheets is the single source of truth
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Authenticated Main App Workspace */
        <div className="flex flex-col lg:flex-row gap-6">
          {/* Left Dark Command Rail */}
          <Sidebar
            activeSection={activeSection}
            onSelectSection={handleSelectSection}
            userPermission={effectivePermission}
            userPhotoUrl={currentUser?.photoURL}
            darkMode={darkMode}
            onToggleDarkMode={setDarkMode}
            onSignOut={handleSignOut}
          />

          {/* Right Main Fluid Workspace Stage */}
          <main className="flex-1 min-w-0 py-2 px-1 sm:px-2 flex flex-col justify-between">
            <div>
              {/* Top Session & Role Switcher Bar */}
              <div className="mb-4 px-4 py-2 rounded-full bg-white/80 dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-[#46464B] dark:text-[#8A90A2]">
                  <Eye className="w-3.5 h-3.5 text-[#006E2F] dark:text-[#4AE176]" />
                  <span>
                    Google OAuth Connected:{' '}
                    <strong className="text-[#191C1F] dark:text-white">
                      {currentUser.email}
                    </strong>{' '}
                    (
                    <span
                      className={`font-bold ${
                        effectivePermission.role === 'Admin'
                          ? 'text-[#006E2F] dark:text-[#4AE176]'
                          : 'text-[#3B82F6]'
                      }`}
                    >
                      {effectivePermission.role}
                    </span>
                    )
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {sheetConfig.spreadsheetId &&
                    sheetConfig.status === 'Connected & Syncing (Live)' && (
                      <button
                        type="button"
                        onClick={() => runLiveSheetSync(true)}
                        disabled={syncState === 'syncing'}
                        title={
                          lastSyncedAt
                            ? `Last synced at ${lastSyncedAt}. Read-only auto-sync every 1 minute. Click to sync now.`
                            : 'Read-only auto-sync with connected Google Sheet every 1 minute. Click to sync now.'
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold transition-all whitespace-nowrap ${
                          syncState === 'error'
                            ? 'bg-[#FFDAD6]/70 dark:bg-[#BA1A1A]/20 text-[#BA1A1A] dark:text-[#FFB4A3] border-[#BA1A1A]/30'
                            : justSynced
                            ? 'bg-[#DCFCE7] dark:bg-[#006E2F]/35 text-[#006E2F] dark:text-[#4AE176] border-[#22C55E]/50 shadow-xs'
                            : 'bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white border-[#E2E6ED] dark:border-white/10 hover:bg-[#E6E9EF] dark:hover:bg-white/10'
                        }`}
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-[#006E2F] dark:text-[#4AE176] ${
                            syncState === 'syncing' ? 'animate-spin' : ''
                          }`}
                        />
                        {syncState === 'syncing' ? (
                          <span>Syncing Sheet...</span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 text-[#006E2F] dark:text-[#4AE176] font-bold">
                              <CheckCircle2 className="w-3 h-3" />
                              {syncState === 'error'
                                ? 'Retry Sync'
                                : lastSyncedAt
                                ? `Synced ${lastSyncedAt}`
                                : 'Synced'}
                            </span>
                            <span className="text-[#9CA3AF] dark:text-white/30">&middot;</span>
                            <span className="font-mono-tabular text-[#46464B] dark:text-[#8A90A2]">
                              Next {formatSyncCountdown(syncCountdownSec)}
                            </span>
                          </span>
                        )}
                      </button>
                    )}

                  {userPermission.role === 'Admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !simulateCatalogMember;
                        setSimulateCatalogMember(next);
                        if (
                          next &&
                          (activeSection === 'settings' || activeSection === 'people')
                        ) {
                          setActiveSection('assign');
                        }
                        showToast(
                          next
                            ? 'Previewing as Catalog Member (Read-Only Mode active)'
                            : 'Restored full Administrator privileges',
                          'success'
                        );
                      }}
                      className="px-3 py-1 rounded-full bg-[#F2F4F8] dark:bg-[#151821] font-semibold text-[#191C1F] dark:text-white hover:bg-[#E0E2E6] transition-colors whitespace-nowrap"
                    >
                      {simulateCatalogMember
                        ? 'Exit Catalog Member View (Restore Admin)'
                        : 'Test Catalog Member View'}
                    </button>
                  )}

                  {hasSheetsToken ? (
                    <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#E8F8EE] dark:bg-[#006E2F]/20 text-[#006E2F] dark:text-[#4AE176] border border-[#22C55E]/30 font-bold whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Google Auth Verified</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleGoogleLogin}
                      disabled={isSigningIn}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#FFF8E6] dark:bg-[#FFAA2C]/20 text-[#B45309] dark:text-[#FFAA2C] border border-[#FFAA2C]/40 font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>{isSigningIn ? 'Authorizing...' : 'Authorize Google Sheets'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Read-Only Status Notice Banner for Non-Admins */}
              {effectivePermission.role !== 'Admin' && (
                <div className="mb-4 p-3.5 rounded-2xl bg-[#EFF6FF] dark:bg-[#1D4ED8]/15 border border-[#3B82F6]/30 flex items-center justify-between gap-3 text-xs text-[#1E40AF] dark:text-[#93C5FD]">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0 text-[#3B82F6]" />
                    <span>
                      <strong>Read-Only Mode Active:</strong> You are logged in as a <strong>Catalog Member</strong>. You can view all listings, barcodes, and reports, but only Administrators can edit, assign UPCs, or modify system settings.
                    </span>
                  </div>
                </div>
              )}

              {/* Active Screen Content */}
              {activeSection === 'summary' && (
                <SummaryView
                  poolItems={activePoolItems}
                  listings={listings}
                  sheetConfig={sheetConfig}
                  auditLogs={auditLogs}
                  isAdmin={effectivePermission.role === 'Admin'}
                  onSelectSection={handleSelectSection}
                />
              )}

              {activeSection === 'assign' && (
                <AssignUpcView
                  poolItems={activePoolItems}
                  listings={listings}
                  sheetConfig={sheetConfig}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  channelFilter={channelFilter}
                  onChannelFilterChange={setChannelFilter}
                  onRequestConfirmation={setPendingConfirm}
                  onShowToast={showToast}
                  onNavigateToSettings={
                    effectivePermission.role === 'Admin'
                      ? () => handleSelectSection('settings')
                      : undefined
                  }
                  onTriggerGoogleLogin={handleGoogleLogin}
                  isGoogleAuthorized={Boolean(currentUser && hasSheetsToken)}
                />
              )}

              {activeSection === 'duplicates' && (
                <DuplicatesAuditView
                  listings={listings}
                  auditLogs={auditLogs}
                  sheetConfig={sheetConfig}
                  onRequestConfirmation={setPendingConfirm}
                  onShowToast={showToast}
                  onNavigateToSettings={
                    effectivePermission.role === 'Admin'
                      ? () => handleSelectSection('settings')
                      : undefined
                  }
                  onRefreshSheet={handleManualRefreshSheet}
                />
              )}

              {activeSection === 'settings' &&
                effectivePermission.role === 'Admin' && (
                  <SheetSettingsView
                    sheetConfig={sheetConfig}
                    poolItems={activePoolItems}
                    listings={listings}
                    permissions={teamPermissions}
                    auditLogs={auditLogs}
                    onRequestConfirmation={setPendingConfirm}
                    onShowToast={showToast}
                    onTriggerGoogleLogin={handleGoogleLogin}
                    isGoogleAuthorized={Boolean(currentUser && hasSheetsToken)}
                  />
                )}

              {activeSection === 'inventory' && (
                <InventoryView
                  poolItems={activePoolItems}
                  listings={listings}
                  sheetConfig={sheetConfig}
                  userPermission={effectivePermission}
                  onRequestConfirmation={setPendingConfirm}
                  onShowToast={showToast}
                  onTriggerGoogleLogin={handleGoogleLogin}
                  isGoogleAuthorized={Boolean(currentUser && hasSheetsToken)}
                />
              )}

              {activeSection === 'people' &&
                effectivePermission.role === 'Admin' && (
                  <PeopleRolesView
                    permissions={teamPermissions}
                    sheetConfig={sheetConfig}
                    currentUserEmail={
                      currentUser?.email || effectivePermission.googleEmail
                    }
                    onRefreshPermissions={loadAdminPermissionsList}
                    onRequestConfirmation={setPendingConfirm}
                    onShowToast={showToast}
                  />
                )}

              {activeSection === 'support' && (
                <SupportView sheetConfig={sheetConfig} />
              )}
            </div>
          </main>
        </div>
      )}

      {/* Mandatory Workspace Confirmation Modal */}
      <ConfirmationModal
        pending={pendingConfirm}
        onCancel={() => setPendingConfirm(null)}
      />

      {/* Toast Notification Banner */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-[#151821] text-white px-5 py-3.5 rounded-full shadow-2xl border border-white/10 flex items-center gap-3">
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#4AE176] shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[#FF6B4A] shrink-0" />
          )}
          <span className="text-xs font-semibold">{toast.message}</span>
        </div>
      )}
    </div>
  );
}
