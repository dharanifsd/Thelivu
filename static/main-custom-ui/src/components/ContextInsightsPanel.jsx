import React from 'react';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';

const AVAILABILITY_BADGE_MAP = {
  AVAILABLE: 'LIVE TEAMWORK GRAPH',
  PARTIAL: 'PARTIAL GRAPH DATA',
  UNAVAILABLE: 'TEAMWORK GRAPH UNAVAILABLE',
  NOT_CONFIGURED: 'TEAMWORK GRAPH NOT CONFIGURED',
};

const INSIGHT_TYPE_LABELS = {
  CROSS_PROJECT_WORKLOAD: 'Cross-Project Workload',
  TEAM_OWNERSHIP_VISIBILITY: 'Team Ownership Visibility',
  TEAM_CONCENTRATION: 'Team Concentration',
};

/**
 * Displays Teamwork Graph context-aware insights separately from Jira delivery risks,
 * showing explicit evidence, source attribution, recommendations, and Context Graph highlighting.
 */
export function ContextInsightsPanel({
  graphData,
  loading,
  error,
  onRetry,
  selectedInsightId,
  onSelectInsight,
  onNavigateContextGraph,
  siteUrl,
}) {
  const availabilityStatus = error
    ? 'UNAVAILABLE'
    : graphData?.availability?.status || 'NOT_CONFIGURED';
  const badgeLabel =
    AVAILABILITY_BADGE_MAP[availabilityStatus] || 'TEAMWORK GRAPH NOT CONFIGURED';
  const insights = Array.isArray(graphData?.contextInsights)
    ? graphData.contextInsights
    : [];
  const querySummary = graphData?.availability?.querySummary || null;
  const partialSummaryText = querySummary
    ? `Teams queries: ${querySummary.teamsSucceeded}/${
        querySummary.teamsSucceeded + querySummary.teamsFailed
      } succeeded · Assigned work queries: ${querySummary.workItemsSucceeded}/${
        querySummary.workItemsSucceeded + querySummary.workItemsFailed
      } succeeded${querySummary.paginationLimited ? ' · Pagination capped' : ''}`
    : null;

  return (
    <section className="tl-card" aria-labelledby="tl-context-insights-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 id="tl-context-insights-heading" className="tl-card__title">
              Teamwork Graph Context Insights
            </h3>
            {!loading ? <StatusBadge label={badgeLabel} /> : null}
          </div>
          <p className="tl-card__subtitle">
            Cross-project workload, team ownership visibility, and team concentration insights backed by Jira REST and Teamwork Graph evidence.
          </p>
        </div>
      </div>

      <div className="tl-card__body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {!loading && availabilityStatus === 'PARTIAL' ? (
          <div className="tl-demo-banner" role="status">
            <div className="tl-demo-banner__left" style={{ flexWrap: 'wrap' }}>
              <span className="tl-demo-banner__title">Partial Graph Data:</span>
              <span>
                {graphData?.availability?.reason ||
                  'Some Teamwork Graph queries could not be completed.'}
              </span>
              {partialSummaryText ? (
                <span style={{ fontSize: 12 }}>({partialSummaryText})</span>
              ) : null}
            </div>
          </div>
        ) : null}

        {loading ? (
          <LoadingState
            message="Generating context-aware insights..."
            detail="Correlating Jira release issues with Teamwork Graph teams and cross-project assignments."
          />
        ) : error || availabilityStatus === 'UNAVAILABLE' ? (
          <ErrorState
            code={error?.code || 'PERMISSION_DENIED'}
            title="Unable to compute Teamwork Graph context insights"
            message={
              error?.message ||
              graphData?.availability?.reason ||
              'Teamwork Graph access is unavailable.'
            }
            onRetry={onRetry}
          />
        ) : availabilityStatus === 'NOT_CONFIGURED' ? (
          <EmptyState
            title="No assigned issues in scope for context insights"
            message={
              graphData?.availability?.reason ||
              'Select a project or release with assigned Jira issues to generate Teamwork Graph context insights.'
            }
          />
        ) : insights.length === 0 ? (
          availabilityStatus === 'PARTIAL' ? (
            <EmptyState
              tone="neutral"
              title="No organizational context signals triggered from partial data"
              message="Only partial Teamwork Graph data was retrieved; incomplete or failed sub-queries were not treated as empty relationships."
            />
          ) : (
            <EmptyState
              tone="success"
              title="No organizational context signals triggered"
              message="Evaluated verified Teamwork Graph team memberships and assigned work items with no cross-project workload, ownership visibility gaps, or team concentration signals."
            />
          )
        ) : (
          <div className="tl-signals-container">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {insights.map((insight) => {
                const isSelected = selectedInsightId === insight.id;
                const evidence = insight.evidence || {};
                const issueKeys = Array.isArray(insight.affectedIssueKeys)
                  ? insight.affectedIssueKeys
                  : [];
                const relatedTeams = Array.isArray(insight.relatedTeams)
                  ? insight.relatedTeams
                  : [];
                const relatedUsers = Array.isArray(insight.relatedUsers)
                  ? insight.relatedUsers
                  : [];

                return (
                  <article
                    key={insight.id}
                    className={`tl-release-card ${isSelected ? 'tl-highlight-card' : ''}`}
                  >
                    <div className="tl-release-card__head">
                      <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                          <StatusBadge
                            label={INSIGHT_TYPE_LABELS[insight.type] || insight.type}
                            tone="Accent"
                          />
                          {insight.severity ? (
                            <StatusBadge label={insight.severity} />
                          ) : (
                            <StatusBadge label={insight.classification || 'SIGNAL'} tone="Info" />
                          )}
                          <StatusBadge label={insight.source} tone="Neutral" />
                        </div>
                        <h4 className="tl-release-card__name">{insight.title}</h4>
                        <p className="tl-release-card__project">{insight.description}</p>
                      </div>

                      <button
                        type="button"
                        className="tl-btn tl-btn--sm"
                        onClick={() => {
                          onSelectInsight(isSelected ? null : insight);
                          if (!isSelected && onNavigateContextGraph) {
                            onNavigateContextGraph();
                          }
                        }}
                      >
                        {isSelected ? 'Highlighted' : 'Highlight in Graph'}
                      </button>
                    </div>

                    {/* Concrete Evidence Grid */}
                    <div className="tl-insight-meta-grid">
                    <div>
                      <div className="tl-meta-item__label">Affected Issues</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                        {issueKeys.map((key) => {
                          const rawUrl =
                            evidence.issueUrl ||
                            (evidence.issueUrlsByKey ? evidence.issueUrlsByKey[key] : null);
                          const href = resolveJiraBrowseUrl(rawUrl, key, siteUrl);
                          return href ? (
                            <a
                              key={key}
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="tl-issue-key tl-issue-link"
                              onClick={(event) => handleJiraLinkClick(event, href)}
                            >
                              {key}
                            </a>
                          ) : (
                            <span key={key} className="tl-issue-key">
                              {key}
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="tl-meta-item__label">Assignees & Teams</div>
                      <div className="tl-meta-item__val" style={{ fontSize: 12, marginTop: 4 }}>
                        {relatedUsers.join(', ') || '—'}
                        {relatedTeams.length > 0
                          ? ` · ${relatedTeams.map((t) => t.displayName).join(', ')}`
                          : ''}
                      </div>
                    </div>

                    <div>
                      <div className="tl-meta-item__label">Evidence Details</div>
                      <div className="tl-meta-item__val" style={{ fontSize: 12, marginTop: 4 }}>
                        {insight.type === 'CROSS_PROJECT_WORKLOAD'
                          ? `${evidence.otherProjectActiveCount} active other-project item(s)${
                              evidence.otherProjectIssueKeys?.length
                                ? `: ${evidence.otherProjectIssueKeys.join(', ')}`
                                : ''
                            }`
                          : insight.type === 'TEAM_OWNERSHIP_VISIBILITY'
                          ? `Team query: ${evidence.teamQueryStatus} (0 teams returned)`
                          : `${evidence.affectedIssueCount} issues in ${evidence.teamName}`}
                      </div>
                    </div>
                  </div>

                  <div style={{ fontSize: 12, color: 'var(--thelivu-text-secondary)', overflowWrap: 'anywhere' }}>
                    <strong>Recommended action:</strong> {insight.recommendation}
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
