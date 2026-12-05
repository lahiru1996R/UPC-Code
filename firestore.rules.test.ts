/**
 * Firestore Security Rules Verification Suite — Dirty Dozen Payloads
 * Verifies all 12 adversarial payloads against the UPC FLOW security invariants.
 */

export interface DirtyDozenTestCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expectedResult: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: DirtyDozenTestCase[] = [
  { id: 1, name: 'Shadow Field Injection on users_permissions', collection: 'users_permissions', operation: 'create', expectedResult: 'PERMISSION_DENIED' },
  { id: 2, name: 'Privilege Escalation on users_permissions by Catalog Member', collection: 'users_permissions', operation: 'update', expectedResult: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unverified Email Spoofing on admins', collection: 'admins', operation: 'create', expectedResult: 'PERMISSION_DENIED' },
  { id: 4, name: 'PII Lateral Read on users_permissions by Non-Owner', collection: 'users_permissions', operation: 'get', expectedResult: 'PERMISSION_DENIED' },
  { id: 5, name: 'Unauthorized sheet_configs Mutation by Catalog Member', collection: 'sheet_configs', operation: 'update', expectedResult: 'PERMISSION_DENIED' },
  { id: 6, name: 'ID Poisoning Attack with 1.5KB path ID', collection: 'listings', operation: 'create', expectedResult: 'PERMISSION_DENIED' },
  { id: 7, name: 'Value Poisoning on listings with oversized title', collection: 'listings', operation: 'update', expectedResult: 'PERMISSION_DENIED' },
  { id: 8, name: 'Identity Spoofing on listings assignedByUid', collection: 'listings', operation: 'create', expectedResult: 'PERMISSION_DENIED' },
  { id: 9, name: 'Timestamp Forgery on listings createdAt', collection: 'listings', operation: 'create', expectedResult: 'PERMISSION_DENIED' },
  { id: 10, name: 'Immutable Field Mutation on listings upcCode', collection: 'listings', operation: 'update', expectedResult: 'PERMISSION_DENIED' },
  { id: 11, name: 'Double Claim on already Assigned upc_pool item', collection: 'upc_pool', operation: 'update', expectedResult: 'PERMISSION_DENIED' },
  { id: 12, name: 'Audit Log Tampering via update/delete', collection: 'audit_logs', operation: 'update', expectedResult: 'PERMISSION_DENIED' },
];
