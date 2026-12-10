import React from 'react';
import { BrandMark } from './BrandMark';
import {
  GraphIcon,
  OverviewIcon,
  ProjectsIcon,
  ReleaseIcon,
  RiskIcon,
  SettingsIcon,
} from './Icons';

export const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: OverviewIcon },
  { id: 'projects', label: 'Projects', icon: ProjectsIcon },
  { id: 'release-readiness', label: 'Release Readiness', icon: ReleaseIcon },
  { id: 'risk-analysis', label: 'Risk Analysis', icon: RiskIcon },
  { id: 'context-graph', label: 'Context Graph', icon: GraphIcon },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

/**
 * Deep navy/charcoal sidebar navigation for THELIVU.
 */
export function Sidebar({
  activeView,
  onSelectView,
  counts,
  bridgeStatus,
  mobileOpen,
  onCloseMobile,
}) {
  const statusDotClass =
    bridgeStatus.state === 'connected'
      ? 'tl-dot tl-dot--ready'
      : bridgeStatus.state === 'error'
      ? 'tl-dot tl-dot--warn'
      : 'tl-dot';

  const statusLabel =
    bridgeStatus.state === 'connected'
      ? 'Forge Bridge: Connected'
      : bridgeStatus.state === 'loading'
      ? 'Forge Bridge: Checking...'
      : 'Forge Bridge: Offline / Preview';

  return (
    <>
      {mobileOpen ? (
        <div className="tl-sidebar-backdrop" onClick={onCloseMobile} aria-hidden="true" />
      ) : null}

      <aside className={`tl-sidebar ${mobileOpen ? 'tl-sidebar--open' : ''}`} aria-label="Primary navigation">
        <div className="tl-sidebar__brand">
          <BrandMark variant="dark" />
        </div>

        <nav className="tl-sidebar__nav">
          <div className="tl-sidebar__section-label">Workspace</div>
          {NAV_ITEMS.map((item) => {
            const IconComponent = item.icon;
            const isActive = activeView === item.id;
            const badgeCount = counts[item.id];

            return (
              <button
                key={item.id}
                type="button"
                className={`tl-nav-item ${isActive ? 'tl-nav-item--active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  onSelectView(item.id);
                  if (onCloseMobile) {
                    onCloseMobile();
                  }
                }}
              >
                <span className="tl-nav-item__main">
                  <IconComponent size={16} />
                  <span>{item.label}</span>
                </span>
                {typeof badgeCount === 'number' ? (
                  <span className="tl-nav-item__count tl-tabular">{badgeCount}</span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="tl-sidebar__footer">
          <p className="tl-sidebar__tagline">From scattered context to confident delivery.</p>
          <div className="tl-sidebar__status">
            <span className={statusDotClass} />
            <span>{statusLabel}</span>
          </div>
        </div>
      </aside>
    </>
  );
}
