import {
  BookOpen,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { DisclaimerFooter } from './DisclaimerFooter';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/research', label: 'New Research', icon: Search },
  { to: '/history', label: 'Research History', icon: History },
  { to: '/sources', label: 'Sources / Corpus', icon: BookOpen },
  { to: '/provisions', label: 'Provisions', icon: Scale },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await signOut();
      navigate('/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  const renderNavLinks = (isCollapsed: boolean, onNavigate?: () => void) => (
    <nav aria-label="Primary navigation" className="flex-1 space-y-1 px-2 py-3">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={onNavigate}
            title={isCollapsed ? item.label : undefined}
            className={({ isActive }) =>
              [
                'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1',
                isActive
                  ? 'bg-[#E4E4E7]/80 text-[#09090B]'
                  : 'text-[#52525B] hover:bg-[#E4E4E7]/50 hover:text-[#09090B]',
                isCollapsed ? 'justify-center px-2' : '',
              ].join(' ')
            }
          >
            <Icon className="h-4 w-4 shrink-0 stroke-[1.75]" aria-hidden="true" />
            {!isCollapsed && <span className="truncate">{item.label}</span>}
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-[#FAFAFA] text-[#09090B]">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Workspace sidebar"
        className={[
          'hidden shrink-0 flex-col border-r border-[#E4E4E7] bg-[#F4F4F5] transition-[width] duration-150 md:flex',
          sidebarCollapsed ? 'w-16' : 'w-60',
        ].join(' ')}
      >
        <div className="flex h-12 items-center justify-between border-b border-[#E4E4E7] px-3">
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <span className="block truncate text-sm font-semibold tracking-tight text-[#09090B]">
                TaxLens India
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!sidebarCollapsed}
            className="rounded-md p-1.5 text-[#52525B] hover:bg-[#E4E4E7] hover:text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {renderNavLinks(sidebarCollapsed)}

        <div className="border-t border-[#E4E4E7] p-3">
          {!sidebarCollapsed && user && (
            <div className="mb-2.5 px-1">
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                Signed in
              </p>
              <p className="mt-0.5 truncate font-mono text-xs text-[#09090B]" title={user.email}>
                {user.email}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            title={sidebarCollapsed ? 'Sign out' : undefined}
            className={[
              'flex w-full items-center gap-2 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#09090B] transition-colors hover:bg-[#F4F4F5] disabled:opacity-60',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900',
              sidebarCollapsed ? 'justify-center px-0' : '',
            ].join(' ')}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {!sidebarCollapsed && <span>{loggingOut ? 'Signing out...' : 'Sign out'}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-zinc-950/30"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 flex w-64 flex-col border-r border-[#E4E4E7] bg-[#F4F4F5]">
            <div className="flex h-12 items-center justify-between border-b border-[#E4E4E7] px-3">
              <span className="text-sm font-semibold tracking-tight text-[#09090B]">
                TaxLens India
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-md p-1.5 text-[#52525B] hover:bg-[#E4E4E7] hover:text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {renderNavLinks(false, () => setMobileMenuOpen(false))}
            <div className="border-t border-[#E4E4E7] p-3">
              {user && (
                <div className="mb-2.5 px-1">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                    Signed in
                  </p>
                  <p className="mt-0.5 truncate font-mono text-xs text-[#09090B]">
                    {user.email}
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={() => void handleLogout()}
                disabled={loggingOut}
                className="flex w-full items-center gap-2 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{loggingOut ? 'Signing out...' : 'Sign out'}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Bar */}
        <header className="flex h-12 items-center justify-between border-b border-[#E4E4E7] bg-[#FFFFFF] px-4 md:hidden">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              className="rounded-md p-1.5 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="text-sm font-semibold tracking-tight text-[#09090B]">
              TaxLens India
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#71717A]">Income Tax</span>
        </header>

        <main className="flex-1">{children}</main>

        <DisclaimerFooter />
      </div>
    </div>
  );
}
