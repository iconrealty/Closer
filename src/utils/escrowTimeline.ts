import {
  EXPECTED_ESCROW_TIMELINE_VALUES,
  ExpectedEscrowTimeline,
} from '../types/crm';

export interface EscrowTimelineOption {
  value: ExpectedEscrowTimeline;
  label: string;
  colorName: string;
  dotColor: string;
  badgeClasses: string;
  markerClasses: string;
  sortRank: number;
}

export const EXPECTED_ESCROW_TIMELINE_OPTIONS: readonly EscrowTimelineOption[] = [
  {
    value: '0_14_days',
    label: '0–14 Days',
    colorName: 'Dark Green',
    dotColor: '#14532D',
    badgeClasses: 'bg-[#E6F2EA] text-[#14532D] border-[#9ECBAE]',
    markerClasses: 'bg-[#E6F2EA] text-[#14532D] border-[#9ECBAE]',
    sortRank: 1,
  },
  {
    value: '15_30_days',
    label: '15–30 Days',
    colorName: 'Green',
    dotColor: '#22C55E',
    badgeClasses: 'bg-[#ECFDF3] text-[#15803D] border-[#86EFAC]',
    markerClasses: 'bg-[#ECFDF3] text-[#15803D] border-[#86EFAC]',
    sortRank: 2,
  },
  {
    value: '31_60_days',
    label: '31–60 Days',
    colorName: 'Yellow',
    dotColor: '#EAB308',
    badgeClasses: 'bg-[#FEF9C3] text-[#854D0E] border-[#FDE047]',
    markerClasses: 'bg-[#FEF9C3] text-[#854D0E] border-[#FDE047]',
    sortRank: 3,
  },
  {
    value: '61_90_days',
    label: '61–90 Days',
    colorName: 'Orange',
    dotColor: '#F97316',
    badgeClasses: 'bg-[#FFEDD5] text-[#C2410C] border-[#FDBA74]',
    markerClasses: 'bg-[#FFEDD5] text-[#C2410C] border-[#FDBA74]',
    sortRank: 4,
  },
  {
    value: '91_120_days',
    label: '91–120 Days',
    colorName: 'Blue',
    dotColor: '#3B82F6',
    badgeClasses: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#93C5FD]',
    markerClasses: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#93C5FD]',
    sortRank: 5,
  },
  {
    value: '121_plus_days',
    label: '121+ Days',
    colorName: 'Purple',
    dotColor: '#8B5CF6',
    badgeClasses: 'bg-[#F5F3FF] text-[#6D28D9] border-[#C4B5FD]',
    markerClasses: 'bg-[#F5F3FF] text-[#6D28D9] border-[#C4B5FD]',
    sortRank: 6,
  },
  {
    value: 'undetermined',
    label: 'Undetermined',
    colorName: 'Gray',
    dotColor: '#9CA3AF',
    badgeClasses: 'bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB]',
    markerClasses: 'bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB]',
    sortRank: 7,
  },
  {
    value: 'on_hold',
    label: 'On Hold',
    colorName: 'Dark Gray',
    dotColor: '#374151',
    badgeClasses: 'bg-[#E5E7EB] text-[#1F2937] border-[#9CA3AF]',
    markerClasses: 'bg-[#E5E7EB] text-[#1F2937] border-[#9CA3AF]',
    sortRank: 8,
  },
] as const;

const TIMELINE_META_MAP: Record<ExpectedEscrowTimeline, EscrowTimelineOption> =
  EXPECTED_ESCROW_TIMELINE_OPTIONS.reduce(
    (acc, opt) => {
      acc[opt.value] = opt;
      return acc;
    },
    {} as Record<ExpectedEscrowTimeline, EscrowTimelineOption>
  );

export function isValidExpectedEscrowTimeline(
  val: unknown
): val is ExpectedEscrowTimeline {
  return (
    typeof val === 'string' &&
    (EXPECTED_ESCROW_TIMELINE_VALUES as readonly string[]).includes(val)
  );
}

export function getEscrowTimelineMeta(
  value?: ExpectedEscrowTimeline | null
): EscrowTimelineOption | undefined {
  if (!value || !isValidExpectedEscrowTimeline(value)) return undefined;
  return TIMELINE_META_MAP[value];
}

export function compareEscrowTimelines(
  a?: ExpectedEscrowTimeline,
  b?: ExpectedEscrowTimeline,
  direction: 'asc' | 'desc' = 'asc'
): number {
  const rankA = a ? getEscrowTimelineMeta(a)?.sortRank ?? 99 : 99;
  const rankB = b ? getEscrowTimelineMeta(b)?.sortRank ?? 99 : 99;
  if (rankA === 99 && rankB === 99) return 0;
  if (rankA === 99) return 1;
  if (rankB === 99) return -1;
  return direction === 'asc' ? rankA - rankB : rankB - rankA;
}
