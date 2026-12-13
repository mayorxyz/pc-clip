import { ChangeEvent } from 'react';

export interface RangeSliderProps {
  id?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  ariaLabel?: string;
  className?: string;
  size?: 'sm' | 'md';
  tone?: 'theme' | 'dark';
  highlightStartPct?: number;
  highlightEndPct?: number;
  dotCount?: number;
}

export function RangeSlider({
  id,
  min,
  max,
  step = 1,
  value,
  disabled = false,
  onChange,
  ariaLabel,
  className = '',
  size = 'md',
  tone = 'theme',
  highlightStartPct,
  highlightEndPct,
  dotCount,
}: RangeSliderProps) {
  const span = max - min;
  const rawPct = span > 0 ? ((value - min) / span) * 100 : 0;
  const pct = Math.min(100, Math.max(0, Number.isFinite(rawPct) ? rawPct : 0));

  const count = dotCount ?? (size === 'sm' ? 7 : 20);
  const padPx = size === 'sm' ? 6 : 8;
  const thumbLeftExpr = `calc(${padPx}px + (100% - ${padPx * 2}px) * ${pct / 100})`;
  const fillWidthExpr =
    pct <= 0 ? '0%' : pct >= 100 ? '100%' : thumbLeftExpr;

  const hasHighlight =
    typeof highlightStartPct === 'number' &&
    typeof highlightEndPct === 'number' &&
    highlightEndPct > highlightStartPct;
  const hlStart = hasHighlight ? Math.max(0, Math.min(100, highlightStartPct)) : 0;
  const hlEnd = hasHighlight ? Math.max(hlStart, Math.min(100, highlightEndPct)) : 0;

  const isDarkTone = tone === 'dark';

  const containerClass = isDarkTone
    ? 'bg-white/10 border border-white/15 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#F26B35]'
    : 'bg-[var(--bg-input)] border border-[var(--border-hairline)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--accent)]';

  const fillStyle = isDarkTone
    ? { width: fillWidthExpr, backgroundColor: 'rgba(255, 255, 255, 0.22)' }
    : {
        width: fillWidthExpr,
        backgroundColor: 'color-mix(in srgb, var(--text-primary) 13%, var(--bg-input))',
      };

  const thumbColorClass = isDarkTone
    ? 'bg-[#F3F1EC] group-hover/slider:bg-[#F26B35] shadow-[0_1px_4px_rgba(0,0,0,0.45)]'
    : 'bg-[var(--text-primary)] group-hover/slider:bg-[var(--accent)] shadow-[0_1px_3px_rgba(20,20,20,0.22)]';

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const parsed = parseFloat(e.target.value);
    if (Number.isFinite(parsed)) {
      onChange(parsed);
    }
  };

  return (
    <div
      className={`group/slider relative flex select-none items-center overflow-hidden transition-colors ${
        size === 'sm' ? 'h-6 rounded-lg' : 'h-9 rounded-xl'
      } ${containerClass} ${disabled ? 'cursor-not-allowed opacity-45' : ''} ${className}`}
    >
      {/* Filled left region with crisp vertical boundary */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 transition-[background-color] duration-150"
        style={fillStyle}
      />

      {/* Optional cut in/out highlight range */}
      {hasHighlight && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 border-x border-[#F26B35]/65 bg-[#F26B35]/22"
          style={{
            left: `${hlStart}%`,
            width: `${Math.max(0.8, hlEnd - hlStart)}%`,
          }}
        />
      )}

      {/* Evenly spaced indicator dots */}
      <div
        aria-hidden="true"
        className="pointer-events-none relative z-[1] flex w-full items-center justify-between"
        style={{ paddingLeft: `${padPx}px`, paddingRight: `${padPx}px` }}
      >
        {Array.from({ length: count }).map((_, idx) => {
          const dotPct = count > 1 ? (idx / (count - 1)) * 100 : 0;
          const isFilled = pct > 0 && dotPct <= pct;
          const isInHighlight = hasHighlight && dotPct >= hlStart && dotPct <= hlEnd;

          let dotClass: string;
          if (isInHighlight) {
            dotClass = 'bg-[#F26B35]';
          } else if (isDarkTone) {
            dotClass = isFilled ? 'bg-white/65' : 'bg-white/25';
          } else {
            dotClass = isFilled ? 'bg-[var(--text-muted)]' : 'bg-[var(--text-faint)]/65';
          }

          return (
            <span
              key={idx}
              className={`rounded-full transition-colors duration-150 ${
                size === 'sm' ? 'h-[3px] w-[3px]' : 'h-[4px] w-[4px]'
              } ${dotClass}`}
            />
          );
        })}
      </div>

      {/* Vertical capsule thumb */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 z-[2] -translate-x-1/2 -translate-y-1/2 rounded-full transition-[transform,background-color] duration-150 ease-out group-hover/slider:scale-y-110 group-active/slider:scale-y-95 ${
          size === 'sm' ? 'h-3.5 w-[3.5px]' : 'h-[18px] w-[5px]'
        } ${thumbColorClass}`}
        style={{ left: thumbLeftExpr }}
      />

      {/* Native accessible range input overlay */}
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={handleChange}
        aria-label={ariaLabel}
        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
    </div>
  );
}

export default RangeSlider;
