import React from 'react';
import { StatusBadge } from './StatusBadge';
import { buildOverviewScopeSummary } from '../utils/overviewScope';

/**
 * High-hierarchy Overview Scope & Readiness Snapshot displayed above KPI cards.
 * Gives engineering leads an instant summary of active scope, release readiness,
 * resolved vs total issues, Teamwork Graph context status, and deterministic vs AI boundaries.
 */
export function OverviewScopeBar({
  selectedProject,
  selectedReleaseId,
  selectedReleaseObj,
  releaseCards,
  scopedIssues,
  issuesLoading,
  issuesError,
  releasesLoading,
  releasesError,
  contextGraph,
  contextGraphLoading,
  contextGraphError,
}) {
  const summary = buildOverviewScopeSummary({
    selectedProject,
    selectedReleaseId,
    selectedReleaseObj,
    releaseCards,
    scopedIssues,
    issuesLoading,
    issuesError,
    releasesLoading,
    releasesError,
    contextGraph,
    contextGraphLoading,
    contextGraphError,
  });

  return (
    <section className="tl-scope-strip" aria-label="Active release scope and status summary">
      <div className="tl-scope-strip__item">
        <span className="tl-scope-strip__label">Active Project &amp; Release</span>
        <div className="tl-scope-strip__value">{summary.projectLabel}</div>
        <span className="tl-scope-strip__sub">
          {summary.releaseLabel} · {summary.releaseMeta}
        </span>
      </div>

      <div className="tl-scope-strip__item">
        <span className="tl-scope-strip__label">Release Readiness</span>
        <div className="tl-scope-strip__value">
          <StatusBadge label={summary.readinessLabel} tone={summary.readinessTone} />
        </div>
        <span className="tl-scope-strip__sub">
          Calculated from live Jira versions &amp; deterministic risk rules
        </span>
      </div>

      <div className="tl-scope-strip__item">
        <span className="tl-scope-strip__label">Resolved / Total Issues</span>
        <div className="tl-scope-strip__value tl-tabular">{summary.issueProgressValue}</div>
        <span className="tl-scope-strip__sub">{summary.issueProgressDetail}</span>
      </div>

      <div className="tl-scope-strip__item">
        <span className="tl-scope-strip__label">Organizational Context</span>
        <div className="tl-scope-strip__value">
          <StatusBadge label={summary.twgLabel} tone={summary.twgTone} />
        </div>
        <span className="tl-scope-strip__sub">
          Teams &amp; cross-project work via Teamwork Graph
        </span>
      </div>

      <div className="tl-scope-strip__legend">
        <div className="tl-inline-row">
          <StatusBadge label="JIRA_REST" tone="JIRA_REST" />
          <StatusBadge label="TEAMWORK_GRAPH" tone="TEAMWORK_GRAPH" />
          <span>
            KPIs, release readiness, and 5 risk rules are deterministic calculations.
          </span>
        </div>
        <div className="tl-inline-row">
          <StatusBadge label="Forge LLMs (On-Platform)" tone="Accent" />
          <span>
            AI Analyst &amp; Executive Reports provide synthesized interpretations grounded in that evidence.
          </span>
        </div>
      </div>
    </section>
  );
}
