import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { ExpectedEscrowTimeline } from '../../types/crm';
import {
  EXPECTED_ESCROW_TIMELINE_OPTIONS,
  getEscrowTimelineMeta,
} from '../../utils/escrowTimeline';

interface EscrowTimelineBadgeProps {
  timeline?: ExpectedEscrowTimeline;
  size?: 'xs' | 'sm';
  className?: string;
}

export const EscrowTimelineBadge: React.FC<EscrowTimelineBadgeProps> = ({
  timeline,
  size = 'xs',
  className = '',
}) => {
  const meta = getEscrowTimelineMeta(timeline);
  if (!meta) return null;

  const sizeClasses =
    size === 'sm'
      ? 'px-2 py-0.5 text-[11px] rounded-md gap-1.5'
      : 'px-1.5 py-0.5 text-[10px] rounded gap-1';

  return (
    <span
      title={`Expected Escrow Timeline: ${meta.label}`}
      className={`inline-flex items-center font-semibold border whitespace-nowrap shrink-0 leading-none ${sizeClasses} ${meta.badgeClasses} ${className}`}
    >
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{ backgroundColor: meta.dotColor }}
        aria-hidden="true"
      />
      <span>{meta.label}</span>
    </span>
  );
};

interface EscrowTimelineMarkerProps {
  timeline?: ExpectedEscrowTimeline;
  size?: 'sm' | 'md';
  className?: string;
}

export const EscrowTimelineMarker: React.FC<EscrowTimelineMarkerProps> = ({
  timeline,
  size = 'md',
  className = '',
}) => {
  const meta = getEscrowTimelineMeta(timeline);
  if (!meta) return null;

  const sizeClasses =
    size === 'sm'
      ? 'px-1.5 py-0.5 text-[10px] gap-1 rounded'
      : 'px-2 py-0.5 text-[11px] gap-1.5 rounded-md';

  return (
    <span
      title={`Expected Escrow Timeline: ${meta.label}`}
      aria-label={`Expected Escrow Timeline: ${meta.label}`}
      className={`inline-flex items-center font-semibold border whitespace-nowrap shrink-0 leading-tight ${sizeClasses} ${meta.markerClasses} ${className}`}
    >
      <span
        className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
        style={{ backgroundColor: meta.dotColor }}
        aria-hidden="true"
      />
      <span>{meta.label}</span>
    </span>
  );
};

interface EscrowTimelineDropdownProps {
  value?: ExpectedEscrowTimeline;
  onChange: (value: ExpectedEscrowTimeline | undefined) => void;
  disabled?: boolean;
  compact?: boolean;
  align?: 'left' | 'right';
  placeholder?: string;
  id?: string;
}

export const EscrowTimelineDropdown: React.FC<EscrowTimelineDropdownProps> = ({
  value,
  onChange,
  disabled = false,
  compact = false,
  align = 'left',
  placeholder = 'Not set',
  id,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const selectedMeta = getEscrowTimelineMeta(value);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 bg-white border border-[#D1D5DB] rounded-lg text-left transition-colors focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:border-[#2563EB] disabled:opacity-60 disabled:cursor-not-allowed hover:border-[#9CA3AF] ${
          compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          {selectedMeta ? (
            <>
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
                style={{ backgroundColor: selectedMeta.dotColor }}
                aria-hidden="true"
              />
              <span className="font-semibold text-[#111827] truncate">
                {selectedMeta.label}
              </span>
            </>
          ) : (
            <>
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 border border-dashed border-[#9CA3AF]"
                aria-hidden="true"
              />
              <span className="font-medium text-[#6B7280] truncate">{placeholder}</span>
            </>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#6B7280] shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Expected Escrow Timeline"
          className={`absolute z-50 mt-1 w-full min-w-[200px] bg-white border border-[#E5E7EB] rounded-lg shadow-lg py-1 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {EXPECTED_ESCROW_TIMELINE_OPTIONS.map((opt) => {
            const isSelected = value === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-left transition-colors ${
                  isSelected
                    ? 'bg-[#EFF6FF] text-[#111827] font-semibold'
                    : 'text-[#374151] hover:bg-[#F9FAFB] font-medium'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
                    style={{ backgroundColor: opt.dotColor }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{opt.label}</span>
                </span>
                {isSelected && <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />}
              </button>
            );
          })}

          {value && (
            <div className="mt-1 pt-1 border-t border-[#F3F4F6]">
              <button
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  onChange(undefined);
                  setOpen(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[#6B7280] hover:text-[#111827] hover:bg-[#F9FAFB] transition-colors"
              >
                <X className="w-3.5 h-3.5 shrink-0" />
                <span>Clear timeline</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
