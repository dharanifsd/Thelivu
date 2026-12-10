import React from 'react';
import { ProjectsIcon, ReleaseIcon, RiskIcon, CheckCircleIcon } from './Icons';

const METRIC_ICON_MAP = {
  'projects-analysed': ProjectsIcon,
  'open-risks': RiskIcon,
  'critical-blockers': RiskIcon,
  'releases-at-risk': ReleaseIcon,
};

/**
 * Displays the four live Overview metric cards calculated from Jira data:
 * 1. Projects Analysed
 * 2. Open Risks
 * 3. Critical Blockers
 * 4. Releases At Risk
 */
export function MetricCards({ metrics }) {
  return (
    <section aria-label="Release intelligence summary metrics">
      <div className="tl-metrics-grid">
        {metrics.map((metric) => {
          const IconComponent = METRIC_ICON_MAP[metric.id] || CheckCircleIcon;
          return (
            <article key={metric.id} className="tl-metric-card">
              <div className="tl-metric-card__top">
                <span className="tl-metric-card__label">{metric.label}</span>
                <span className="tl-metric-card__icon">
                  <IconComponent size={16} />
                </span>
              </div>
              <div className="tl-metric-card__value tl-tabular">{metric.value}</div>
              <div className="tl-metric-card__footer">
                <span>{metric.caption}</span>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
