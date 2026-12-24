import {
  AudioLines,
  Film,
  FolderOpen,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Scissors,
  Settings,
  Sun,
} from 'lucide-react';
import { useState } from 'react';
import { PageId } from '../types/app';

interface SidebarNavProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  onNewClip: () => void;
  clipCount: number;
  activeQueueCount: number;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const HIDE_SCROLLBAR = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

export function SidebarNav({
  activePage,
  onNavigate,
  onNewClip,
  clipCount,
  activeQueueCount,
  theme,
  onToggleTheme,
}: SidebarNavProps) {
  const [collapsed, setCollapsed] = useState(false);
  const isDark = theme === 'dark';

  const navItems: Array<{
    id: PageId;
    label: string;
    icon: typeof FolderOpen;
    badge?: number;
    highlight?: boolean;
  }> = [
    {
      id: 'library',
      label: 'Library',
      icon: FolderOpen,
      badge: clipCount > 0 ? clipCount : undefined,
    },
    { id: 'create', label: 'Create', icon: Scissors },
    { id: 'audio', label: 'Audio', icon: AudioLines },
    {
      id: 'queue',
      label: 'Queue',
      icon: Layers,
      badge: activeQueueCount > 0 ? activeQueueCount : undefined,
      highlight: activeQueueCount > 0,
    },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <>
      {/* Desktop Left Sidebar: sticky 100vh, non-scrolling, curved rail */}
      <aside
        aria-label="Primary sidebar"
        className={`hidden lg:flex lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:flex-col lg:justify-between lg:overflow-hidden lg:rounded-r-3xl lg:border-y lg:border-r lg:border-[var(--border-hairline)] lg:bg-[var(--bg-card)] lg:py-5 lg:shadow-[var(--shadow-card)] lg:transition-[width,padding] lg:duration-200 lg:ease-out ${
          collapsed ? 'lg:w-[80px] lg:px-3' : 'lg:w-[252px] lg:px-5'
        }`}
      >
        <div className="min-h-0 space-y-6">
          {/* Brand + Fold Toggle */}
          <div
            className={`flex items-center ${
              collapsed ? 'flex-col gap-2.5' : 'justify-between gap-2'
            }`}
          >
            <button
              type="button"
              onClick={() => onNavigate('library')}
              title={collapsed ? 'clipper — Library' : undefined}
              className={`flex min-w-0 items-center rounded-2xl py-1 text-left transition-all duration-150 hover:bg-[var(--bg-input)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
                collapsed ? 'justify-center px-1.5' : 'gap-2.5 px-2'
              }`}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-xs">
                <Film className="h-4 w-4" aria-hidden="true" />
              </span>
              {!collapsed && (
                <span className="font-display truncate text-lg font-bold tracking-tight text-[var(--text-primary)]">
                  clipper
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] transition-all duration-150 hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Primary Action */}
          <button
            type="button"
            onClick={onNewClip}
            title={collapsed ? 'New clip' : undefined}
            className={`flex min-h-[42px] w-full items-center justify-center rounded-full bg-[var(--btn-primary-bg)] text-sm font-medium text-[var(--btn-primary-text)] shadow-sm transition-all duration-200 ease-out hover:bg-[var(--btn-primary-hover)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35] focus-visible:ring-offset-2 ${
              collapsed ? 'px-0' : 'gap-2 px-4 py-2'
            }`}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!collapsed && <span className="whitespace-nowrap">New clip</span>}
          </button>

          {/* Navigation Links */}
          <nav aria-label="Main navigation" className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={
                    collapsed
                      ? `${item.label}${item.badge !== undefined ? ` (${item.badge})` : ''}`
                      : undefined
                  }
                  className={`relative flex min-h-[42px] w-full items-center rounded-full text-sm transition-all duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] ${
                    collapsed ? 'justify-center px-0' : 'justify-between gap-3 px-4 py-2'
                  } ${
                    isActive
                      ? 'bg-[var(--bg-subtle)] font-semibold text-[var(--text-primary)] shadow-2xs'
                      : 'font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span
                    className={`flex items-center whitespace-nowrap ${
                      collapsed ? 'justify-center' : 'gap-3'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 transition-colors ${
                        isActive ? 'text-[#F26B35]' : 'text-[var(--text-muted)]'
                      }`}
                      aria-hidden="true"
                    />
                    {!collapsed && <span>{item.label}</span>}
                  </span>

                  {!collapsed && item.badge !== undefined && (
                    <span
                      className={`font-mono-tabular rounded-full px-2 py-0.5 text-xs font-semibold ${
                        item.highlight
                          ? 'bg-[#F26B35] text-[#141414]'
                          : 'bg-[var(--bg-badge)] text-[var(--text-primary)]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}

                  {collapsed && item.badge !== undefined && (
                    <span
                      aria-hidden="true"
                      className={`absolute top-1.5 right-2 h-2 w-2 rounded-full ${
                        item.highlight ? 'bg-[#F26B35]' : 'bg-[var(--text-primary)]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Theme Switcher & Workspace Indicator */}
        <div className="shrink-0 space-y-2">
          <button
            type="button"
            role="switch"
            aria-checked={isDark}
            onClick={onToggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={
              collapsed
                ? isDark
                  ? 'Dark mode (click for light)'
                  : 'Light mode (click for dark)'
                : undefined
            }
            data-testid="sidebar-theme-toggle"
            className={`flex min-h-[40px] w-full items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] text-xs font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35] ${
              collapsed ? 'justify-center p-2' : 'justify-between gap-2 px-3.5 py-2'
            }`}
          >
            {collapsed ? (
              isDark ? (
                <Moon className="h-4 w-4 text-[#F26B35]" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
              )
            ) : (
              <>
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  {isDark ? (
                    <Moon className="h-4 w-4 shrink-0 text-[#F26B35]" aria-hidden="true" />
                  ) : (
                    <Sun className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                  )}
                  <span>Dark mode</span>
                </span>
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 ${
                    isDark ? 'bg-[#F26B35]' : 'bg-[var(--bg-badge)]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform duration-200 ${
                      isDark ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    }`}
                  />
                </span>
              </>
            )}
          </button>

          <div
            className={`shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] transition-all duration-200 ${
              collapsed ? 'flex items-center justify-center p-2.5' : 'px-4 py-2'
            }`}
            title={collapsed ? 'Local desktop workspace' : undefined}
          >
            {collapsed ? (
              <span
                className="h-2 w-2 rounded-full bg-[var(--status-ok-text)]"
                aria-label="Local desktop workspace active"
              />
            ) : (
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                <span className="truncate font-medium text-[var(--text-primary)]">
                  Local workspace
                </span>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-ok-text)]" />
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Responsive Tablet / Mobile Header: sticky top, curved bar */}
      <header className="sticky top-0 z-30 shrink-0 px-2.5 pt-2 lg:hidden">
        <div className="flex min-w-0 items-center justify-between gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)]/95 px-2.5 py-2 shadow-[var(--shadow-card)] backdrop-blur-sm sm:px-3.5">
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full py-0.5 pr-1 text-base font-bold text-[var(--text-primary)]"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]">
              <Film className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="font-display">clipper</span>
          </button>

          <nav
            aria-label="Mobile navigation"
            className={`flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-full bg-[var(--bg-input)] p-0.5 ${HIDE_SCROLLBAR}`}
          >
            {navItems.map((item) => {
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`min-h-[32px] shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition-all duration-150 ${
                    isActive
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-2xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {item.label}
                  {item.badge !== undefined ? ` (${item.badge})` : ''}
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-pressed={isDark}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)]"
            >
              {isDark ? (
                <Moon className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
              ) : (
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={onNewClip}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--btn-primary-bg)] px-3.5 py-1 text-xs font-medium text-[var(--btn-primary-text)] transition-all duration-150 hover:bg-[var(--btn-primary-hover)] active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New clip</span>
            </button>
          </div>
        </div>
      </header>
    </>
  );
}