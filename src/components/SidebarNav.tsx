import { Film, FolderOpen, Layers, Plus, Scissors, Settings } from 'lucide-react';
import { PageId } from '../types/app';

interface SidebarNavProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  onNewClip: () => void;
  clipCount: number;
  activeQueueCount: number;
}

export function SidebarNav({
  activePage,
  onNavigate,
  onNewClip,
  clipCount,
  activeQueueCount,
}: SidebarNavProps) {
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
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-[248px] lg:shrink-0 lg:flex-col lg:justify-between lg:border-r lg:border-[var(--border-hairline)] lg:bg-[var(--bg-card)] lg:px-5 lg:py-6">
        <div className="space-y-8">
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="flex items-center gap-2.5 rounded-xl px-2 py-1 text-left transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#141414] text-white shrink-0">
              <Film className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-[#141414] whitespace-nowrap">
              Clipwright
            </span>
          </button>

          <button
            type="button"
            onClick={onNewClip}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[#141414] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#2A2A2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35] focus-visible:ring-offset-2"
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>New clip</span>
          </button>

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
                  className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-full px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] ${
                    isActive
                      ? 'bg-[#EFECE6] text-[#141414] font-semibold'
                      : 'text-[#5C5954] hover:bg-[#F6F4F0] hover:text-[#141414]'
                  }`}
                >
                  <span className="flex items-center gap-3 whitespace-nowrap">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[#F26B35]' : 'text-[#78746E]'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`font-mono-tabular rounded-full px-2 py-0.5 text-xs font-semibold ${
                        item.highlight
                          ? 'bg-[#F26B35] text-[#141414]'
                          : 'bg-[#E5E1DA] text-[#141414]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[#F6F4F0] p-4">
          <div className="text-xs font-medium text-[#141414]">Local desktop mode</div>
          <p className="mt-1 text-xs leading-relaxed text-[#5C5954]">
            Direct-disk batch workflow prototype behind clean CutEngine &amp; FileIndex interfaces.
          </p>
        </div>
      </aside>

      {/* Responsive Tablet / Mobile Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-card)]/95 backdrop-blur-sm lg:hidden">
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="flex items-center gap-2 text-base font-bold text-[#141414] whitespace-nowrap shrink-0"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#141414] text-white">
              <Film className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="font-display">Clipwright</span>
          </button>

          <nav aria-label="Mobile navigation" className="flex items-center gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`min-h-[38px] rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'bg-[#141414] text-white'
                      : 'text-[#5C5954] hover:bg-[#EFECE6] hover:text-[#141414]'
                  }`}
                >
                  {item.label}
                  {item.badge !== undefined ? ` (${item.badge})` : ''}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={onNewClip}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#141414] px-3.5 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New clip</span>
          </button>
        </div>
      </header>
    </>
  );
}
