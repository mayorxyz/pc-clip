import { Check, ChevronDown } from 'lucide-react';
import {
  Children,
  Fragment,
  isValidElement,
  ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

interface SelectOption {
  value: string;
  label: ReactNode;
  disabled: boolean;
}

interface SelectChangeEvent {
  target: { value: string };
}

interface SelectProps {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: SelectChangeEvent) => void;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
  'aria-label'?: string;
  id?: string;
  name?: string;
  title?: string;
}

function collectOptions(children: ReactNode, acc: SelectOption[]): void {
  Children.forEach(children, (child) => {
    if (child === null || child === undefined || typeof child === 'boolean') return;
    if (isValidElement(child)) {
      if (child.type === Fragment) {
        collectOptions((child.props as { children?: ReactNode }).children, acc);
        return;
      }
      if (child.type === 'option') {
        const props = child.props as {
          value?: string | number;
          disabled?: boolean;
          children?: ReactNode;
        };
        acc.push({
          value: String(props.value ?? ''),
          label: props.children,
          disabled: Boolean(props.disabled),
        });
      }
    }
  });
}

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  placement: 'bottom' | 'top';
}

export default function Select({
  value,
  defaultValue,
  onChange,
  disabled = false,
  className = '',
  children,
  'aria-label': ariaLabel,
  id,
  name,
  title,
}: SelectProps) {
  const options: SelectOption[] = [];
  collectOptions(children, options);

  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState<string>(() =>
    String(defaultValue ?? options[0]?.value ?? ''),
  );
  const selectedValue = isControlled ? String(value) : internalValue;

  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((opt) => opt.value === selectedValue);
  const selectedLabel = selected?.label ?? (isControlled ? String(value ?? '') : '');

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedHeight = Math.min(options.length * 38 + 12, 288);
    const spaceBelow = window.innerHeight - rect.bottom;
    const placement: 'bottom' | 'top' = spaceBelow < estimatedHeight && rect.top > spaceBelow ? 'top' : 'bottom';
    const top = placement === 'bottom' ? rect.bottom + 6 : rect.top - estimatedHeight - 6;
    const width = Math.max(rect.width, 160);
    let left = rect.left;
    if (left + width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - width - 8);
    }
    setPosition({ top, left, width, placement });
  }, [options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const handleScroll = () => updatePosition();
    window.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    return () => {
      window.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
    };
  }, [open, updatePosition]);

  const choose = (option: SelectOption) => {
    if (option.disabled) return;
    if (!isControlled) setInternalValue(option.value);
    setOpen(false);
    onChange?.({ target: { value: option.value } });
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        name={name}
        title={title}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
        }}
        className={`relative inline-flex items-center text-left ${className}`}
      >
        <span className="block min-w-0 flex-1 truncate pr-5">{selectedLabel}</span>
        <ChevronDown
          className={`pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-60 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open &&
        position &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              width: position.width,
              zIndex: 1000,
            }}
            className="max-h-72 overflow-y-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.28)]"
          >
            {options.map((option) => {
              const isSelected = option.value === selectedValue;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  onClick={() => choose(option)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    isSelected
                      ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="min-w-0 truncate">{option.label}</span>
                  {isSelected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[#F26B35]" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
