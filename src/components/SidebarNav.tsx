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
  Subtitles,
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
    { id: 'captions', label: 'Captions', icon: Subtitles },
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
    <aside
      aria-label="Primary sidebar"
      className={`sticky top-0 flex h-screen shrink-0 flex-col gap-4 overflow-x-hidden overflow-y-auto rounded-r-3xl border-y border-r border-[var(--border-hairline)] bg-[var(--bg-card)] py-5 shadow-[var(--shadow-card)] transition-[width,padding] duration-200 ease-out [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
        collapsed ? 'w-[80px] px-3' : 'w-[252px] px-5'
      }`}
    >
        <div className="-mx-0.5 min-h-0 flex-1 space-y-6 overflow-x-hidden overflow-y-auto px-0.5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {/* Brand + Fold Toggle */}
          <div
            className={`flex items-center ${
              collapsed ? 'justify-center' : 'justify-between gap-2'
            }`}
          >
            {!collapsed && (
              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="flex min-w-0 items-center gap-2.5 rounded-2xl px-2 py-1 text-left transition-all duration-150 hover:bg-[var(--bg-input)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-xs">
                  <Film className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="font-display truncate text-lg font-bold tracking-tight text-[var(--text-primary)]">
                  clipper
                </span>
              </button>
            )}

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
        <div className="relative z-10 shrink-0 space-y-2 border-t border-[var(--border-hairline)] bg-[var(--bg-card)] pt-3">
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
        </div>
    </aside>
  );
}