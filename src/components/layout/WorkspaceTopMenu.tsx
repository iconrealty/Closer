import React, { useMemo } from 'react';
import { useCrm } from '../../context/CrmContext';
import { Client, formatClientDisplayName } from '../../types/crm';
import { formatDate } from '../../utils/formatters';

export type WorkspaceTopTabId = 'dashboard' | 'follow_through' | 'little_moments';

interface WorkspaceTopMenuProps {
  activeTab: WorkspaceTopTabId | null;
  onSelectTab: (tab: WorkspaceTopTabId) => void;
}

export const WorkspaceTopMenu: React.FC<WorkspaceTopMenuProps> = ({
  activeTab,
  onSelectTab,
}) => {
  const { clients, searchQuery } = useCrm();
  const todayStr = new Date().toISOString().split('T')[0];

  const { circleCount, overdueCount, followThroughCount, activityCount } = useMemo(() => {
    const matchesSearch = (c: Client) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const display = formatClientDisplayName(c).toLowerCase();
      return (
        display.includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.phone.includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.criteriaNotes.toLowerCase().includes(q) ||
        c.locations.some((l) => l.toLowerCase().includes(q)) ||
        (c.nextFollowUpNote && c.nextFollowUpNote.toLowerCase().includes(q)) ||
        c.activity.some(
          (a) =>
            a.summary.toLowerCase().includes(q) ||
            (a.details && a.details.toLowerCase().includes(q))
        )
      );
    };

    const filtered = clients.filter(matchesSearch);
    let overdue = 0;
    let inbound = 0;
    let dueToday = 0;
    let showings = 0;
    let activities = 0;

    filtered.forEach((c) => {
      activities += c.activity.length;
      if (c.stage === 'new_lead') {
        inbound += 1;
      } else if (c.stage !== 'closed') {
        if (c.nextFollowUpDate < todayStr) overdue += 1;
        else if (c.nextFollowUpDate === todayStr) dueToday += 1;
      }

      c.sentProperties?.forEach((p) => {
        if (p.status === 'showing_scheduled' || p.status === 'to_show') {
          showings += 1;
        }
      });
    });

    return {
      circleCount: filtered.length,
      overdueCount: overdue,
      followThroughCount: overdue + inbound + dueToday + showings,
      activityCount: activities,
    };
  }, [clients, searchQuery, todayStr]);

  return (
    <div className="bg-cream px-4 sm:px-6 pt-3 pb-2 shrink-0 flex items-center justify-between gap-4 border-b border-[#EFEBE2]/70">
      <nav
        className="flex items-center gap-6 sm:gap-8 select-none overflow-x-auto no-scrollbar"
        aria-label="Workspace sections"
      >
        <button
          type="button"
          onClick={() => onSelectTab('dashboard')}
          aria-current={activeTab === 'dashboard' ? 'page' : undefined}
          className={`font-display min-h-[40px] sm:min-h-0 py-1.5 transition-colors whitespace-nowrap shrink-0 text-[16px] sm:text-[17px] tracking-[-0.025em] cursor-pointer flex items-baseline gap-2 ${
            activeTab === 'dashboard'
              ? 'font-bold text-[#203B40]'
              : 'font-semibold text-tan-500/80 hover:text-[#203B40]'
          }`}
        >
          <span>Dashboard</span>
          <span
            className={`text-[15px] sm:text-[16px] font-bold tabular-nums tracking-[-0.02em] ${
              activeTab === 'dashboard' ? 'text-olive-700' : 'text-tan-400'
            }`}
          >
            {circleCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('follow_through')}
          aria-current={activeTab === 'follow_through' ? 'page' : undefined}
          className={`font-display min-h-[40px] sm:min-h-0 py-1.5 transition-colors whitespace-nowrap shrink-0 text-[16px] sm:text-[17px] tracking-[-0.025em] cursor-pointer flex items-baseline gap-2 ${
            activeTab === 'follow_through'
              ? 'font-bold text-[#203B40]'
              : 'font-semibold text-tan-500/80 hover:text-[#203B40]'
          }`}
        >
          <span>Today&apos;s Follow-Through</span>
          {followThroughCount > 0 && (
            <span
              className={`text-[15px] sm:text-[16px] font-bold tabular-nums tracking-[-0.02em] ${
                overdueCount > 0
                  ? 'text-rust-600'
                  : activeTab === 'follow_through'
                  ? 'text-olive-700'
                  : 'text-tan-400'
              }`}
            >
              {followThroughCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('little_moments')}
          aria-current={activeTab === 'little_moments' ? 'page' : undefined}
          className={`font-display min-h-[40px] sm:min-h-0 py-1.5 transition-colors whitespace-nowrap shrink-0 text-[16px] sm:text-[17px] tracking-[-0.025em] cursor-pointer flex items-baseline gap-2 ${
            activeTab === 'little_moments'
              ? 'font-bold text-[#203B40]'
              : 'font-semibold text-tan-500/80 hover:text-[#203B40]'
          }`}
        >
          <span>Recent Activity</span>
          <span
            className={`text-[15px] sm:text-[16px] font-bold tabular-nums tracking-[-0.02em] ${
              activeTab === 'little_moments' ? 'text-olive-700' : 'text-tan-400'
            }`}
          >
            {activityCount}
          </span>
        </button>
      </nav>

      <div className="hidden lg:flex items-center text-right whitespace-nowrap shrink-0">
        <span className="font-display text-xs font-semibold text-tan-500 tabular-nums tracking-[-0.01em]">
          {formatDate(new Date().toISOString())}
        </span>
      </div>
    </div>
  );
};
