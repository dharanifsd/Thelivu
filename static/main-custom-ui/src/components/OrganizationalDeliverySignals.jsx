import React from 'react';
import { GraphIcon, RiskIcon, UsersIcon } from './Icons';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';

const AVAILABILITY_BADGE_MAP = {
  AVAILABLE: 'LIVE TEAMWORK GRAPH',
  PARTIAL: 'PARTIAL GRAPH DATA',
  UNAVAILABLE: 'TEAMWORK GRAPH UNAVAILABLE',
  NOT_CONFIGURED: 'TEAMWORK GRAPH NOT CONFIGURED',
};

const SIGNAL_DEFINITIONS = [
  {
    key: 'CROSS_PROJECT_WORKLOAD',
    summaryField: 'crossProjectWorkloadCount',
    label: 'Cross-project workload',
    icon: GraphIcon,
    emptyText: 'No competing cross-project work detected on assigned release issues.',
  },
  {
    key: 'TEAM_OWNERSHIP_VISIBILITY',
    summaryField: 'teamOwnershipVisibilityCount',
    label: 'Team ownership visibility',
    icon: UsersIcon,
    emptyText: 'All high/critical assigned release issues have verified team visibility.',
  },
  {
    key: 'TEAM_CONCENTRATION',
    summaryField: 'teamConcentrationCount',
    label: 'Team concentration',
    icon: RiskIcon,
    emptyText: 'No single team holds multiple high/critical release issues.',
  },
];

/**
 * Overview section titled "Organizational Delivery Signals" summarizing the 3
 * evidence-backed Teamwork Graph intelligence categories.
 */
export function OrganizationalDeliverySignals({
  graphData,
  loading,
  error,
  onRetry,
  onSelectInsight,
  onNavigateContextGraph,
}) {
  const availabilityStatus = error
    ? 'UNAVAILABLE'
    : graphData?.availability?.status || 'NOT_CONFIGURED';
  const badgeLabel =
    AVAILABILITY_BADGE_MAP[availabilityStatus] || 'TEAMWORK GRAPH NOT CONFIGURED';

  const insights = Array.isArray(graphData?.contextInsights)
    ? graphData.contextInsights
    : [];
  const summary = graphData?.insightSummary || {
    crossProjectWorkloadCount: 0,
    teamOwnershipVisibilityCount: 0,
    teamConcentrationCount: 0,
    totalInsights: 0,
  };

  return (
    <section className="tl-card" aria-labelledby="tl-org-signals-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 id="tl-org-signals-heading" className="tl-card__title">
              Organizational Delivery Signals
            </h3>
            {!loading ? <StatusBadge label={badgeLabel} /> : null}
          </div>
          <p className="tl-card__subtitle">
            Evidence-backed context signals combining Jira release scope with Teamwork Graph teams and cross-project workload.
          </p>
        </div>

        <button
          type="button"
          className="tl-btn tl-btn--sm"
          onClick={onNavigateContextGraph}
        >
          Open Context Graph
        </button>
      </div>

      <div className="tl-card__body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {!loading && availabilityStatus === 'PARTIAL' && graphData?.availability?.reason ? (
          <div className="tl-demo-banner" role="status">
            <div className="tl-demo-banner__left" style={{ flexWrap: 'wrap' }}>
              <GraphIcon size={15} />
              <span className="tl-demo-banner__title">Partial Graph Data:</span>
              <span>{graphData.availability.reason}</span>
            </div>
          </div>
        ) : null}

        {loading ? (
          <LoadingState
            message="Evaluating organizational delivery signals..."
            detail="Synthesizing Jira release issues with Teamwork Graph assignee context."
          />
        ) : error || availabilityStatus === 'UNAVAILABLE' ? (
          <ErrorState
            code={error?.code || 'PERMISSION_DENIED'}
            title="Organizational Delivery Signals unavailable"
            message={
              error?.message ||
              graphData?.availability?.reason ||
              'Teamwork Graph context could not be retrieved.'
            }
            onRetry={onRetry}
          />
        ) : availabilityStatus === 'NOT_CONFIGURED' ? (
          <EmptyState
            title="No assigned release issues for signal evaluation"
            message={
              graphData?.availability?.reason ||
              'Select a project or release with assigned Jira issues to evaluate organizational delivery signals.'
            }
          />
        ) : (
          <div className="tl-signals-container">
            <div className="tl-signals-grid">
              {SIGNAL_DEFINITIONS.map((sig) => {
                const IconComp = sig.icon;
                const matching = insights.filter((item) => item.type === sig.key);
                const count = Number(summary[sig.summaryField] ?? matching.length);
                const primaryInsight = matching[0] || null;
                const sourceLabel = primaryInsight
                  ? primaryInsight.source
                  : 'JIRA_REST + TEAMWORK_GRAPH';

                return (
                  <article key={sig.key} className="tl-release-card tl-signal-card">
                    <div className="tl-signal-card__head">
                      <div className="tl-signal-card__title-wrap">
                        <span className="tl-metric-card__icon">
                          <IconComp size={15} />
                        </span>
                        <h4 className="tl-release-card__name">{sig.label}</h4>
                      </div>
                      <span className="tl-signal-card__count tl-tabular">{count}</span>
                    </div>

                    <p className="tl-signal-card__desc">
                      {primaryInsight ? primaryInsight.description : sig.emptyText}
                    </p>

                    <div className="tl-signal-card__foot">
                      <div className="tl-signal-card__source">
                        <StatusBadge label={sourceLabel} tone="Neutral" />
                      </div>
                      {primaryInsight ? (
                        <button
                          type="button"
                          className="tl-btn tl-btn--sm"
                          onClick={() => {
                            onSelectInsight(primaryInsight);
                            onNavigateContextGraph();
                          }}
                        >
                          Highlight in Graph
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
