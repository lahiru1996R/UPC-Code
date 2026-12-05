import React from 'react';
import {
  LayoutGrid,
  QrCode,
  GitCompare,
  SlidersHorizontal,
  Package,
  Users,
  HelpCircle,
  Sun,
  Moon,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { NavSection, UserPermission } from '../types';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  userPermission: UserPermission;
  userPhotoUrl?: string | null;
  darkMode: boolean;
  onToggleDarkMode: (dark: boolean) => void;
  onSignOut: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSelectSection,
  userPermission,
  userPhotoUrl,
  darkMode,
  onToggleDarkMode,
  onSignOut,
}) => {
  const isAdmin = userPermission.role === 'Admin';

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.FC<{ className?: string }>;
    adminOnly?: boolean;
  }> = [
    { id: 'summary', label: 'Summary', icon: LayoutGrid },
    { id: 'assign', label: 'Assign UPC', icon: QrCode },
    { id: 'duplicates', label: 'Duplicates & Audit', icon: GitCompare },
    { id: 'settings', label: 'Sheet Settings', icon: SlidersHorizontal, adminOnly: true },
    { id: 'inventory', label: 'Inventory', icon: Package },
    { id: 'people', label: 'People & Roles', icon: Users, adminOnly: true },
    { id: 'support', label: 'Support', icon: HelpCircle },
  ];

  const visibleNavItems = navItems.filter((item) => !item.adminOnly || isAdmin);

  const initials = userPermission.fullName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <aside className="w-[256px] shrink-0 bg-[#151821] text-white rounded-[32px] p-5 flex flex-col justify-between min-h-[calc(100vh-2rem)] shadow-xl select-none">
      {/* Top Brand & Navigation */}
      <div>
        {/* Brand Header */}
        <div className="flex items-center gap-3 px-2 pt-2 pb-7">
          <div className="w-10 h-10 rounded-full bg-[#22C55E]/20 border border-[#22C55E]/40 flex items-center justify-center shrink-0">
            <RefreshCw className="w-5 h-5 text-[#4AE176]" />
          </div>
          <div className="min-w-0">
            <div className="text-base font-extrabold tracking-tight text-white leading-tight whitespace-nowrap">
              UPC FLOW
            </div>
            <div className="text-[11px] font-medium tracking-wider text-[#8A90A2] uppercase whitespace-nowrap">
              Enterprise Core
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1.5" aria-label="Main Navigation">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`w-full flex items-center gap-3.5 px-4 py-3 rounded-full text-[13.5px] font-semibold transition-all duration-150 whitespace-nowrap ${
                  isActive
                    ? 'bg-white text-[#151821] shadow-md'
                    : 'text-[#8A90A2] hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[#151821]' : 'text-[#8A90A2]'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Profile Card & Theme Mode */}
      <div className="pt-6 border-t border-white/10 space-y-4">
        {/* User Profile Card */}
        <div className="bg-[#1B1E26] rounded-2xl p-3 border border-white/5">
          <div className="flex items-center gap-3">
            {userPhotoUrl ? (
              <img
                src={userPhotoUrl}
                alt={userPermission.fullName}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full object-cover border border-[#4AE176]/50 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-[#262B38] text-white font-bold text-xs flex items-center justify-center border border-[#4AE176]/40 shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-white truncate">
                {userPermission.fullName}
              </div>
              <div className="flex items-center gap-1 text-[11px] text-[#8A90A2] truncate mt-0.5">
                <ShieldCheck className="w-3 h-3 text-[#4AE176] shrink-0" />
                <span>{userPermission.role}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              title="Sign Out"
              className="p-2 rounded-full text-[#8A90A2] hover:text-white hover:bg-white/10 transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Display Mode Selector */}
        <div>
          <div className="flex items-center justify-between text-[11px] text-[#8A90A2] px-1 mb-2">
            <span>Theme Mode</span>
            <span className="text-white/70 font-medium">
              {darkMode ? 'Dark' : 'Light'}
            </span>
          </div>
          <div className="grid grid-cols-2 bg-[#1B1E26] p-1 rounded-full border border-white/5">
            <button
              type="button"
              onClick={() => onToggleDarkMode(false)}
              className={`flex items-center justify-center gap-1.5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                !darkMode
                  ? 'bg-white text-[#151821] shadow-sm'
                  : 'text-[#8A90A2] hover:text-white'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Light</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleDarkMode(true)}
              className={`flex items-center justify-center gap-1.5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap ${
                darkMode
                  ? 'bg-white text-[#151821] shadow-sm'
                  : 'text-[#8A90A2] hover:text-white'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>Dark</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
