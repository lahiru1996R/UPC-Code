import React, { useState, useMemo } from 'react';
import {
  UserPlus,
  Shield,
  Ban,
  CheckCircle2,
  ArrowUpDown,
  Search,
  X,
  Trash2,
  Crown,
  UserCheck,
} from 'lucide-react';
import {
  UserPermission,
  UserRole,
  SheetConfig,
  PendingConfirmation,
} from '../types';
import {
  grantUserAccess,
  updateUserRoleOrStatus,
  removeUserPermission,
  recordAuditLog,
} from '../services/catalogRepository';
import {
  appendUserPermissionToGoogleSheet,
  updateUserPermissionInGoogleSheet,
  deleteUserPermissionFromGoogleSheet,
  appendAuditRowToGoogleSheet,
} from '../services/googleSheetsService';

interface PeopleRolesViewProps {
  permissions: UserPermission[];
  sheetConfig: SheetConfig;
  currentUserEmail: string;
  onRefreshPermissions: () => Promise<void>;
  onRequestConfirmation: (confirm: PendingConfirmation) => void;
  onShowToast: (msg: string, type?: 'success' | 'error') => void;
}

export const PeopleRolesView: React.FC<PeopleRolesViewProps> = ({
  permissions,
  sheetConfig,
  currentUserEmail,
  onRefreshPermissions,
  onRequestConfirmation,
  onShowToast,
}) => {
  const [showAddModal, setShowAddModal] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('Catalog Member');
  const [searchFilter, setSearchFilter] = useState('');

  const activeAdminEmail = currentUserEmail.trim().toLowerCase() || 'lahirurodrigo.ds@gmail.com';

  // Ensure Admin data is always included and displayed
  const allDisplayPermissions = useMemo(() => {
    const list = [...permissions];
    if (!list.some((u) => u.googleEmail.toLowerCase() === activeAdminEmail)) {
      list.unshift({
        id: 'admin_primary_account',
        workspaceId: 'enterprise_core',
        googleEmail: activeAdminEmail,
        fullName: 'Lahiru Rodrigo (Admin)',
        avatarUrl: '',
        role: 'Admin',
        status: 'Active',
        addedBy: activeAdminEmail,
        addedByUid: 'admin',
        dateAdded: new Date().toISOString().split('T')[0],
      });
    }
    return list;
  }, [permissions, activeAdminEmail]);

  const filteredUsers = useMemo(() => {
    return allDisplayPermissions.filter((u) => {
      if (!searchFilter.trim()) return true;
      const q = searchFilter.toLowerCase();
      return (
        u.googleEmail.toLowerCase().includes(q) ||
        u.fullName.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
      );
    });
  }, [allDisplayPermissions, searchFilter]);

  const handleGrantAccess = () => {
    if (!newEmail.trim() || !newEmail.includes('@')) {
      onShowToast('Please enter a valid Google email address.', 'error');
      return;
    }

    const targetEmail = newEmail.trim().toLowerCase();
    const targetName = newFullName.trim() || targetEmail.split('@')[0];

    onRequestConfirmation({
      title: 'Grant Google Account Access',
      description: `This will append ${targetEmail} with role '${newRole}' directly to the 'Users_Permissions' tab in ${sheetConfig.sheetTitle}.`,
      targetTab: 'Users_Permissions',
      affectedSummary: `Email: ${targetEmail} | Name: ${targetName} | Role: ${newRole} | Status: Active`,
      confirmLabel: 'Grant Access',
      onConfirm: async () => {
        const created = await grantUserAccess(targetEmail, targetName, newRole);
        await appendUserPermissionToGoogleSheet(sheetConfig.spreadsheetId, created);

        const log = await recordAuditLog(
          `Granted ${newRole} Access`,
          'N/A',
          `Added ${targetEmail} (${newRole}) to Users_Permissions tab`,
          'SUCCESS'
        );
        await appendAuditRowToGoogleSheet(sheetConfig.spreadsheetId, log);

        setNewEmail('');
        setNewFullName('');
        setNewRole('Catalog Member');
        setShowAddModal(false);
        await onRefreshPermissions();
        onShowToast(
          `Granted ${newRole} access to ${targetEmail} and synced to Users_Permissions!`,
          'success'
        );
      },
    });
  };

  const handleToggleRole = (userPerm: UserPermission) => {
    const nextRole: UserRole =
      userPerm.role === 'Admin' ? 'Catalog Member' : 'Admin';
    onRequestConfirmation({
      title:
        nextRole === 'Admin'
          ? 'Promote to Administrator'
          : 'Demote to Catalog Member',
      description: `Change role for ${userPerm.googleEmail} from '${userPerm.role}' to '${nextRole}' in Users_Permissions?`,
      targetTab: 'Users_Permissions',
      affectedSummary: `User: ${userPerm.googleEmail} | Role: ${userPerm.role} -> ${nextRole}`,
      confirmLabel:
        nextRole === 'Admin' ? 'Promote to Admin' : 'Demote to Catalog Member',
      onConfirm: async () => {
        await updateUserRoleOrStatus(userPerm, { role: nextRole });
        await updateUserPermissionInGoogleSheet(
          sheetConfig.spreadsheetId,
          userPerm.googleEmail,
          nextRole,
          userPerm.status
        );
        await recordAuditLog(
          `Changed Role: ${userPerm.googleEmail}`,
          'N/A',
          `Updated role to ${nextRole} in Users_Permissions`,
          'VERIFIED'
        );
        await onRefreshPermissions();
        onShowToast(
          `${userPerm.fullName} is now ${nextRole}.`,
          'success'
        );
      },
    });
  };

  const handleToggleAccessStatus = (userPerm: UserPermission) => {
    if (userPerm.googleEmail.toLowerCase() === activeAdminEmail) {
      onShowToast('You cannot revoke your own active Admin session.', 'error');
      return;
    }

    const nextStatus = userPerm.status === 'Active' ? 'Revoked' : 'Active';
    onRequestConfirmation({
      title:
        nextStatus === 'Revoked'
          ? 'Revoke Google Account Access'
          : 'Reactivate Google Account Access',
      description:
        nextStatus === 'Revoked'
          ? `Immediately revoke access for ${userPerm.googleEmail}? All subsequent app requests from this user will be blocked with Access Denied.`
          : `Reactivate access for ${userPerm.googleEmail} in Users_Permissions?`,
      targetTab: 'Users_Permissions',
      affectedSummary: `User: ${userPerm.googleEmail} | Status: ${userPerm.status} -> ${nextStatus}`,
      confirmLabel: nextStatus === 'Revoked' ? 'Revoke Access' : 'Reactivate Access',
      variant: nextStatus === 'Revoked' ? 'danger' : 'primary',
      onConfirm: async () => {
        await updateUserRoleOrStatus(userPerm, { status: nextStatus });
        await updateUserPermissionInGoogleSheet(
          sheetConfig.spreadsheetId,
          userPerm.googleEmail,
          userPerm.role,
          nextStatus
        );
        await recordAuditLog(
          `${nextStatus} Access: ${userPerm.googleEmail}`,
          'N/A',
          `Set Users_Permissions status to ${nextStatus}`,
          nextStatus === 'Revoked' ? 'BLOCKED' : 'SUCCESS'
        );
        await onRefreshPermissions();
        onShowToast(
          `Access for ${userPerm.googleEmail} is now ${nextStatus}.`,
          nextStatus === 'Revoked' ? 'error' : 'success'
        );
      },
    });
  };

  const handleRemoveUser = (userPerm: UserPermission) => {
    if (userPerm.googleEmail.toLowerCase() === activeAdminEmail) {
      onShowToast('You cannot remove your own primary Admin account.', 'error');
      return;
    }

    onRequestConfirmation({
      title: 'Remove User Access Record',
      description: `Permanently remove user record for ${userPerm.googleEmail} from Users_Permissions? This will revoke access completely.`,
      targetTab: 'Users_Permissions',
      affectedSummary: `Remove User: ${userPerm.googleEmail} | Role: ${userPerm.role}`,
      confirmLabel: 'Remove User',
      variant: 'danger',
      onConfirm: async () => {
        await removeUserPermission(userPerm.id);
        await deleteUserPermissionFromGoogleSheet(
          sheetConfig.spreadsheetId,
          userPerm.googleEmail
        );
        await recordAuditLog(
          `Removed User: ${userPerm.googleEmail}`,
          'N/A',
          `Deleted user record from Users_Permissions`,
          'VERIFIED'
        );
        await onRefreshPermissions();
        onShowToast(`Removed ${userPerm.googleEmail} from authorized users directory.`, 'success');
      },
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#191C1F] dark:text-white leading-tight">
            People &amp; Roles
          </h1>
          <p className="text-[13px] text-[#46464B] dark:text-[#8A90A2] mt-0.5">
            Google OAuth 2.0 Role-Based Access Control synced with the Users_Permissions sheet tab
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#76777C] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Search email or role..."
              className="pl-9 pr-4 py-2 bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 rounded-full text-xs text-[#191C1F] dark:text-white placeholder-[#76777C] w-56 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#151821] dark:bg-white text-white dark:text-[#151821] text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add User</span>
          </button>
        </div>
      </div>

      {/* Role Policy Overview Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[#7E22CE] dark:text-[#C084FC]">
              Admin Role Permissions
            </span>
            <Shield className="w-4 h-4 text-[#7E22CE] dark:text-[#C084FC]" />
          </div>
          <p className="text-xs text-[#46464B] dark:text-gray-300 leading-relaxed">
            Full access to <strong>Sheet Settings</strong>, <strong>People &amp; Roles</strong>, and the locked <strong>UPC_Pool</strong> tab. Can add, import, or purge unused barcodes, manage team permissions, and inspect all audit trails.
          </p>
        </div>

        <div className="bg-white dark:bg-[#1B1E26] rounded-[24px] p-5 border border-[#E2E6ED] dark:border-white/10">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
              Catalog Member Permissions
            </span>
            <CheckCircle2 className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
          </div>
          <p className="text-xs text-[#46464B] dark:text-gray-300 leading-relaxed">
            Can allocate next available barcodes via <strong>Assign UPC</strong>, expand existing products across marketplaces, and run the <strong>Duplicates &amp; Audit</strong> scanner. Strictly blocked from raw <code>UPC_Pool</code>, <code>Sheet Settings</code>, and <code>People &amp; Roles</code>.
          </p>
        </div>
      </div>

      {/* Users_Permissions Table */}
      <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] p-6 border border-[#E2E6ED] dark:border-white/10 shadow-xs">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-bold text-[#191C1F] dark:text-white">
              Authorized Workspace Directory ({filteredUsers.length})
            </h2>
            <p className="text-xs text-[#76777C] dark:text-[#8A90A2]">
              Sheet Tab: Users_Permissions (Google_Email | Full_Name | Role | Status | Added_By | Date_Added)
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E6ED] dark:border-white/10 text-[11px] font-bold uppercase tracking-wider text-[#76777C] dark:text-[#8A90A2]">
                <th className="py-3 px-3">User</th>
                <th className="py-3 px-3">Google Email</th>
                <th className="py-3 px-3">Role</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3">Date Added</th>
                <th className="py-3 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6ED]/60 dark:divide-white/5 text-xs">
              {filteredUsers.map((u) => {
                const initials = u.fullName
                  .split(' ')
                  .map((p) => p[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase();

                return (
                  <tr
                    key={u.id}
                    className="hover:bg-[#F7F9FD] dark:hover:bg-white/5 transition-colors"
                  >
                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-8 h-8 rounded-full font-bold text-[11px] flex items-center justify-center shrink-0 ${
                            u.role === 'Admin'
                              ? 'bg-[#7E22CE] text-white'
                              : 'bg-[#151821] text-white'
                          }`}
                        >
                          {initials}
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-[#191C1F] dark:text-white">
                              {u.fullName}
                            </span>
                            {u.role === 'Admin' && (
                              <Crown className="w-3.5 h-3.5 text-[#7E22CE] dark:text-[#C084FC]" />
                            )}
                          </div>
                          {u.googleEmail.toLowerCase() === activeAdminEmail && (
                            <span className="text-[10px] text-[#006E2F] dark:text-[#4AE176] font-semibold">
                              (Current Signed In Admin)
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-3 font-mono-tabular text-[#46464B] dark:text-gray-300">
                      {u.googleEmail}
                    </td>
                    <td className="py-3.5 px-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold text-[11px] ${
                          u.role === 'Admin'
                            ? 'bg-[#F3E8FF] dark:bg-[#7E22CE]/20 text-[#7E22CE] dark:text-[#C084FC]'
                            : 'bg-[#EFF6FF] dark:bg-[#3B82F6]/20 text-[#1D4ED8] dark:text-[#60A5FA]'
                        }`}
                      >
                        {u.role === 'Admin' ? <Shield className="w-3 h-3" /> : <UserCheck className="w-3 h-3" />}
                        <span>{u.role}</span>
                      </span>
                    </td>
                    <td className="py-3.5 px-3">
                      <span
                        className={`font-bold ${
                          u.status === 'Active'
                            ? 'text-[#006E2F] dark:text-[#4AE176]'
                            : 'text-[#BA1A1A] dark:text-[#FFB4A3]'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 font-mono-tabular text-[#76777C]">
                      {u.dateAdded}
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleRole(u)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] text-[#191C1F] dark:text-white text-[11px] font-semibold hover:bg-[#E6E8EC] transition-colors whitespace-nowrap"
                        >
                          {u.role === 'Admin' ? <ArrowUpDown className="w-3 h-3 text-[#76777C]" /> : <Crown className="w-3 h-3 text-[#7E22CE]" />}
                          <span>
                            {u.role === 'Admin'
                              ? 'Demote to Member'
                              : 'Promote to Admin'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleAccessStatus(u)}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors whitespace-nowrap ${
                            u.status === 'Active'
                              ? 'bg-[#FFDAD6]/70 text-[#BA1A1A] hover:bg-[#FFDAD6]'
                              : 'bg-[#E8F8EE] text-[#006E2F] hover:opacity-80'
                          }`}
                        >
                          {u.status === 'Active' ? (
                            <>
                              <Ban className="w-3 h-3" />
                              <span>Revoke Access</span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Reactivate Access</span>
                            </>
                          )}
                        </button>

                        {u.googleEmail.toLowerCase() !== activeAdminEmail && (
                          <button
                            type="button"
                            onClick={() => handleRemoveUser(u)}
                            className="p-1.5 rounded-full bg-[#FFDAD6]/50 text-[#BA1A1A] hover:bg-[#FFDAD6] transition-colors"
                            title="Remove User Record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add User Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-[#1B1E26] rounded-[28px] max-w-md w-full p-6 border border-[#E2E6ED] dark:border-white/10 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-[#191C1F] dark:text-white">
                  Authorize Google Account
                </h3>
                <p className="text-xs text-[#76777C]">
                  Writes directly to the Users_Permissions Google Sheet tab
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-full text-[#76777C] hover:text-[#191C1F]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#191C1F] dark:text-gray-200 mb-1.5">
                  Google Email Address
                </label>
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="colleague@company.com"
                  className="w-full px-4 py-2.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs text-[#191C1F] dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#191C1F] dark:text-gray-200 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  placeholder="Taylor Morgan"
                  className="w-full px-4 py-2.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs text-[#191C1F] dark:text-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#191C1F] dark:text-gray-200 mb-1.5">
                  Select Role
                </label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full px-4 py-2.5 rounded-full bg-[#F2F4F8] dark:bg-[#151821] border border-[#E2E6ED] dark:border-white/10 text-xs font-semibold text-[#191C1F] dark:text-white focus:outline-none"
                >
                  <option value="Catalog Member">Catalog Member (Standard User)</option>
                  <option value="Admin">Admin (Full Sheet &amp; Pool Governance)</option>
                </select>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-full text-xs font-semibold text-[#46464B] bg-[#ECEEF2] dark:bg-white/10 dark:text-gray-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGrantAccess}
                className="px-5 py-2 rounded-full text-xs font-bold bg-[#151821] text-white dark:bg-white dark:text-[#151821]"
              >
                Grant Access
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
