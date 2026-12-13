import { CutLayout } from '../engine';
import { RATIOS, RatioConfig } from '../utils/configLoader';

interface LayoutOptionCardsProps {
  value: CutLayout;
  onChange: (layout: CutLayout) => void;
}

function RatioShapeIcon({
  ratio,
  selected,
}: {
  ratio: RatioConfig;
  selected: boolean;
}) {
  // Compute normalized frame box inside a 32x32 bounding square
  const w = ratio.width || 16;
  const h = ratio.height || 9;
  const aspect = w / h;
  const maxBox = 24;
  let boxW = maxBox;
  let boxH = maxBox;
  if (aspect >= 1) {
    boxW = maxBox;
    boxH = Math.max(8, Math.round(maxBox / aspect));
  } else {
    boxH = maxBox;
    boxW = Math.max(8, Math.round(maxBox * aspect));
  }

  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)]">
      <div
        className={`rounded-[3px] border transition-colors ${
          ratio.id === 'original' ? 'border-dashed' : ''
        } ${
          selected
            ? 'border-[var(--border-strong)] bg-[var(--btn-primary-bg)]'
            : 'border-[var(--text-muted)] bg-[var(--bg-badge)]'
        }`}
        style={{ width: `${boxW}px`, height: `${boxH}px` }}
        aria-hidden="true"
      />
    </div>
  );
}

export function LayoutOptionCards({ value, onChange }: LayoutOptionCardsProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Output aspect ratio"
      className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
    >
      {RATIOS.map((opt) => {
        const selected = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.id)}
            className={`flex w-full items-center justify-between gap-3 rounded-2xl border bg-[var(--bg-card)] p-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35] focus-visible:ring-offset-1 ${
              selected
                ? 'border-[var(--border-strong)] ring-1 ring-[var(--border-strong)] shadow-[var(--shadow-card)]'
                : 'border-[var(--border-hairline)] hover:border-[var(--border-hover)]'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                  selected ? 'border-[var(--border-strong)]' : 'border-[var(--border-hover)]'
                }`}
              >
                {selected && <span className="h-2 w-2 rounded-full bg-[var(--border-strong)]" />}
              </span>

              <RatioShapeIcon ratio={opt} selected={selected} />

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono-tabular text-xs font-bold text-[var(--text-primary)]">
                    {opt.id === 'original' ? 'Original' : opt.id}
                  </span>
                  {opt.id !== 'original' && (
                    <span className="truncate text-xs font-medium text-[var(--text-secondary)]">
                      · {opt.label}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                  {opt.useCase}
                </div>
              </div>
            </div>

            <div className="font-mono-tabular text-[11px] font-semibold text-[var(--text-secondary)] shrink-0">
              {opt.width > 0 ? `${opt.width}×${opt.height}` : 'Source'}
            </div>
          </button>
        );
      })}
    </div>
  );
}
