export type PlatformType = 'Amazon' | 'Walmart';
export type AmazonMarketplace = 'US' | 'CA' | 'UK' | 'DE' | 'JP' | 'AU';
export type WalmartMarketplace = 'US' | 'CA' | 'MX';
export type MarketplaceCode = AmazonMarketplace | WalmartMarketplace;

export type UserRole = 'Admin' | 'Catalog Member';
export type UserAccessStatus = 'Active' | 'Revoked';

export type NavSection =
  | 'summary'
  | 'assign'
  | 'duplicates'
  | 'settings'
  | 'inventory'
  | 'people'
  | 'support';

export interface UserPermission {
  id: string;
  workspaceId: string;
  googleEmail: string;
  fullName: string;
  avatarUrl: string;
  role: UserRole;
  status: UserAccessStatus;
  addedBy: string;
  addedByUid: string;
  dateAdded: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SheetConfig {
  id: string;
  workspaceId: string;
  spreadsheetId: string;
  sheetUrl: string;
  sheetTitle: string;
  ownerEmail: string;
  status: 'Connected & Syncing (Live)' | 'Disconnected';
  lastPolledAt: string;
  blockDuplicatesRealtime: boolean;
  autoGenerateWalmartSku: boolean;
  lockClaimedPoolRows: boolean;
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UpcPoolItem {
  id: string;
  workspaceId: string;
  upcCode: string;
  batchNotes: string;
  dateAdded: string;
  status: 'Available' | 'Assigned';
  batchId: string;
  claimedByUid: string;
  sheetRow?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarketplaceListing {
  id: string;
  workspaceId: string;
  upcCode: string;
  listingName: string;
  platform: PlatformType;
  marketplace: MarketplaceCode;
  itemId: string;
  sku: string;
  assignedByUid: string;
  assignedByEmail: string;
  dateAssigned: string;
  status: 'Active' | 'Blocked' | 'Flagged';
  sheetRow: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogEntry {
  id: string;
  workspaceId: string;
  timestamp: string;
  actionType: string;
  userUid: string;
  userEmail: string;
  upcCode: string;
  details: string;
  result: 'SUCCESS' | 'BLOCKED' | 'VERIFIED';
  createdAt?: unknown;
}

export interface ActiveConflict {
  id: string;
  upcCode: string;
  platform: PlatformType;
  marketplace: MarketplaceCode;
  primaryListing: MarketplaceListing;
  conflictingListing: MarketplaceListing;
  reason: string;
}

export interface PendingConfirmation {
  title: string;
  description: string;
  targetTab: string;
  affectedSummary: string;
  confirmLabel: string;
  variant?: 'primary' | 'danger';
  onConfirm: () => Promise<void>;
}
