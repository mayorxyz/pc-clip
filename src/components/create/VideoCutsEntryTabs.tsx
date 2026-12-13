import { AlertCircle, Check, Plus, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { parseTargetVideoCutsText, TargetCutParseItem } from '../../utils/cutsParser';
import { formatDurationHuman, formatTimecode, parseTimestamp } from '../../utils/time';

interface VideoCutsEntryTabsProps {
  videoName: string;
  videoDuration?: number;
  currentTime?: number;
  startText: string;
  endText: string;
  nameText: string;
  onStartTextChange: (val: string) => void;
  onEndTextChange: (val: string) => void;
  onNameTextChange: (val: string) => void;
  typeError?: string | null;
  onSubmitTyped: () => void;
  primaryTypeLabel?: string;
  secondaryTypeLabel?: string;
  onSecondaryTyped?: () => void;
  onAddPastedItems: (items: TargetCutParseItem[]) => void;
  secondaryPasteLabel?: string;
  onSecondaryPasteItems?: (items: TargetCutParseItem[]) => void;
  disabled?: boolean;
  compact?: boolean;
}

const HIDE_SCROLLBAR = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

export function VideoCutsEntryTabs({
  videoName,
  videoDuration,
  currentTime,
  startText,
  endText,
  nameText,
  onStartTextChange,
  onEndTextChange,
  onNameTextChange,
  typeError,
  onSubmitTyped,
  primaryTypeLabel = 'Add cut',
  secondaryTypeLabel,
  onSecondaryTyped,
  onAddPastedItems,
  secondaryPasteLabel,
  onSecondaryPasteItems,
  disabled = false,
  compact = false,
}: VideoCutsEntryTabsProps) {
  const [activeTab, setActiveTab] = useState<'type' | 'paste'>('type');
  const [pasteRaw, setPasteRaw] = useState('');

  const parsed = useMemo(
    () => parseTargetVideoCutsText(pasteRaw, videoDuration),
    [pasteRaw, videoDuration],
  );

  const parsedStart = parseTimestamp(startText);
  const parsedEnd = parseTimestamp(endText);
  const typedRangeValid =
    parsedStart !== null && parsedEnd !== null && parsedEnd > parsedStart;

  const validItems = useMemo(
    () => parsed.items.filter((i) => !i.error),
    [parsed.items],
  );

  const handleConfirmPasteAdd = (mode: 'primary' | 'secondary') => {
    if (validItems.length === 0) return;
    if (mode === 'secondary' && onSecondaryPasteItems) {
      onSecondaryPasteItems(validItems);
    } else {
      onAddPastedItems(validItems);
    }
    setPasteRaw('');
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !disabled) {
      e.preventDefault();
      onSubmitTyped();
    }
  };

  return (
    <div className="min-w-0 space-y-3">
      {/* Tab Switcher */}
      <div className="flex min-w-0 items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label={`Add timestamps to ${videoName}`}
          className="inline-flex shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'type'}
            onClick={() => setActiveTab('type')}
            className={`min-h-[30px] rounded-full px-3.5 text-xs font-semibold transition-colors ${
              activeTab === 'type'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Type
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'paste'}
            onClick={() => setActiveTab('paste')}
            className={`min-h-[30px] rounded-full px-3.5 text-xs font-semibold transition-colors ${
              activeTab === 'paste'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Paste
          </button>
        </div>

        <span
          title={videoName}
          className="font-mono-tabular min-w-0 truncate text-right text-[11px] text-[var(--text-muted)]"
        >
          Target: {videoName}
        </span>
      </div>

      {/* TAB 1: TYPE */}
      {activeTab === 'type' && (
        <div className="min-w-0 space-y-3">
          <div
            className={`grid min-w-0 gap-2.5 ${
              compact
                ? 'grid-cols-1 sm:grid-cols-12 sm:items-end'
                : 'grid-cols-1 sm:grid-cols-2'
            }`}
          >
            <div className={`min-w-0 ${compact ? 'sm:col-span-3' : ''}`}>
              <div className="flex min-w-0 items-center justify-between gap-1">
                <label className="truncate text-[11px] font-semibold text-[var(--text-secondary)]">
                  Start
                </label>
                {currentTime !== undefined && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onStartTextChange(formatTimecode(currentTime, true))}
                    className="shrink-0 text-[11px] font-semibold text-[var(--accent-text)] hover:underline disabled:opacity-40"
                  >
                    Use playhead
                  </button>
                )}
              </div>
              <input
                type="text"
                value={startText}
                disabled={disabled}
                onChange={(e) => onStartTextChange(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="0:04 or 4.5"
                aria-label={`Start timestamp for ${videoName}`}
                className="font-mono-tabular mt-1 min-h-[36px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--border-strong)] focus-visible:outline-none disabled:opacity-50"
              />
            </div>

            <div className={`min-w-0 ${compact ? 'sm:col-span-3' : ''}`}>
              <div className="flex min-w-0 items-center justify-between gap-1">
                <label className="truncate text-[11px] font-semibold text-[var(--text-secondary)]">
                  End
                </label>
                {currentTime !== undefined && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onEndTextChange(formatTimecode(currentTime, true))}
                    className="shrink-0 text-[11px] font-semibold text-[var(--accent-text)] hover:underline disabled:opacity-40"
                  >
                    Use playhead
                  </button>
                )}
              </div>
              <input
                type="text"
                value={endText}
                disabled={disabled}
                onChange={(e) => onEndTextChange(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="0:34 or 34"
                aria-label={`End timestamp for ${videoName}`}
                className="font-mono-tabular mt-1 min-h-[36px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--border-strong)] focus-visible:outline-none disabled:opacity-50"
              />
            </div>

            <div className={`min-w-0 ${compact ? 'sm:col-span-4' : 'sm:col-span-2'}`}>
              <label className="block truncate text-[11px] font-semibold text-[var(--text-secondary)]">
                Clip name <span className="font-normal text-[var(--text-muted)]">(optional)</span>
              </label>
              <input
                type="text"
                value={nameText}
                disabled={disabled}
                onChange={(e) => onNameTextChange(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="cold_open"
                aria-label={`Clip name for ${videoName}`}
                className="mt-1 min-h-[36px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--border-strong)] focus-visible:outline-none disabled:opacity-50"
              />
            </div>

            {compact && (
              <div className="flex items-end sm:col-span-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onSubmitTyped}
                  className="inline-flex min-h-[36px] w-full items-center justify-center gap-1 rounded-full bg-[var(--btn-primary-bg)] px-3.5 text-xs font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{primaryTypeLabel}</span>
                </button>
              </div>
            )}
          </div>

          {!compact && (
            <>
              <div className="font-mono-tabular flex min-w-0 items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                <span className="truncate">Formats: HH:MM:SS, MM:SS, or seconds (.mmm)</span>
                {typedRangeValid && parsedStart !== null && parsedEnd !== null && (
                  <span className="shrink-0 font-bold text-[var(--text-primary)]">
                    {formatDurationHuman(parsedEnd - parsedStart)}
                  </span>
                )}
              </div>

              {typeError && (
                <p className="text-xs font-medium text-[var(--status-err-text)]" role="alert">
                  {typeError}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onSubmitTyped}
                  className="inline-flex min-h-[40px] min-w-[120px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-bold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{primaryTypeLabel}</span>
                </button>

                {secondaryTypeLabel && onSecondaryTyped && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={onSecondaryTyped}
                    className="inline-flex min-h-[40px] min-w-[120px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[#F26B35] px-4 py-2 text-xs font-bold text-[#141414] transition-colors hover:bg-[#E05A24] disabled:opacity-40"
                  >
                    <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{secondaryTypeLabel}</span>
                  </button>
                )}
              </div>
            </>
          )}

          {compact && typeError && (
            <p className="text-xs font-medium text-[var(--status-err-text)]" role="alert">
              {typeError}
            </p>
          )}
        </div>
      )}

      {/* TAB 2: PASTE */}
      {activeTab === 'paste' && (
        <div className="min-w-0 space-y-2.5">
          <textarea
            rows={compact ? 3 : 4}
            value={pasteRaw}
            disabled={disabled}
            onChange={(e) => setPasteRaw(e.target.value)}
            placeholder={`Paste timestamps for ${videoName}:\n{"label": "cold_open", "start": "00:00:04", "end": "00:00:34"}\n00:01:10 - 00:01:55 highlight`}
            aria-label={`Paste timestamps for ${videoName}`}
            className="font-mono-tabular w-full rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35] disabled:opacity-50"
          />

          {parsed.items.length > 0 && (
            <div className="min-w-0 space-y-2 overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  <span className="font-mono-tabular text-[var(--accent-text)]">
                    {parsed.validCount} {parsed.validCount === 1 ? 'cut' : 'cuts'}
                  </span>{' '}
                  detected
                  {parsed.errorCount > 0 && (
                    <span className="ml-2 font-semibold text-[var(--status-err-text)]">
                      · {parsed.errorCount} {parsed.errorCount === 1 ? 'error' : 'errors'}
                    </span>
                  )}
                </span>

                <button
                  type="button"
                  onClick={() => setPasteRaw('')}
                  className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Clear
                </button>
              </div>

              <ul
                className={`max-h-32 space-y-1 overflow-y-auto text-[11px] ${HIDE_SCROLLBAR}`}
              >
                {parsed.items.map((item) => (
                  <li
                    key={item.id}
                    className={`flex min-w-0 items-start justify-between gap-2 rounded-xl px-2.5 py-1.5 ${
                      item.error
                        ? 'bg-[var(--status-err-bg)] text-[var(--status-err-text)]'
                        : 'bg-[var(--bg-input)] text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-1.5">
                      {item.error ? (
                        <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <Check
                          className="mt-0.5 h-3 w-3 shrink-0 text-[var(--status-ok-text)]"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0 flex-1 break-words">
                        <span className="font-semibold">{item.name}</span>
                        {item.error ? (
                          <span className="ml-1.5">— {item.error}</span>
                        ) : (
                          <span className="font-mono-tabular ml-1.5 text-[var(--text-secondary)]">
                            {item.segments
                              .map((s) => `${s.startText} → ${s.endText}`)
                              .join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={disabled || validItems.length === 0}
                  onClick={() => handleConfirmPasteAdd('primary')}
                  className="inline-flex min-h-[36px] min-w-[120px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 text-xs font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {validItems.length <= 1 ? 'Add cuts' : `Add cuts (${validItems.length})`}
                  </span>
                </button>

                {secondaryPasteLabel && onSecondaryPasteItems && (
                  <button
                    type="button"
                    disabled={disabled || validItems.length === 0}
                    onClick={() => handleConfirmPasteAdd('secondary')}
                    className="inline-flex min-h-[36px] min-w-[120px] flex-1 items-center justify-center gap-1.5 rounded-full bg-[#F26B35] px-4 text-xs font-bold text-[#141414] transition-colors hover:bg-[#E05A24] disabled:opacity-40"
                  >
                    <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{secondaryPasteLabel}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}