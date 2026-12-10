import React, { useEffect } from 'react';
import { CloseIcon, ExternalLinkIcon, GraphIcon, RiskIcon } from './Icons';
import { StatusBadge } from './StatusBadge';
import { ErrorState, LoadingState } from './FeedbackStates';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';
import { buildIssueDrawerData, handleDrawerEscapeKey } from '../utils/issueDrawerModel';

/**
 * Right-side enterprise details drawer displaying Jira issue metadata,
 * deterministic delivery risk findings, and Teamwork Graph organizational context.
 */
export function IssueDetailsDrawer({
  issue,
  risks = [],
  contextGraph = null,
  contextGraphLoading = false,
  contextGraphError = null,
  onRetryContextGraph,
  siteUrl = '',
  onClose,
}) {
  const isOpen = Boolean(issue && issue.key);

  // Close on Escape key and prevent background body scrolling while drawer is open
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event) => handleDrawerEscapeKey(event, onClose);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const data = buildIssueDrawerData({
    issue,
    risks,
    contextGraph,
    contextGraphLoading,
    contextGraphError,
    siteUrl,
  });

  if (!data) {
    return null;
  }

  const { issue: details, risks: issueRisks, orgContext } = data;

  return (
    <div
      className="tl-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tl-issue-drawer-title"
      onClick={onClose}
    >
      <aside className="tl-drawer" onClick={(event) => event.stopPropagation()}>
        {/* Header */}
        <header className="tl-drawer__header">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
              <span className="tl-issue-key">{details.key}</span>
              <StatusBadge
                label={details.status}
                tone={details.statusCategory === 'done' ? 'Ready' : 'Info'}
              />
              {details.priority ? <StatusBadge label={details.priority} /> : null}
              <StatusBadge label="LIVE JIRA DATA" tone="LIVE JIRA DATA" />
            </div>
            <h2 id="tl-issue-drawer-title" className="tl-drawer__title">
              {details.summary}
            </h2>
          </div>

          <div className="tl-drawer__header-actions">
            {details.jiraBrowseUrl ? (
              <a
                href={details.jiraBrowseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="tl-btn tl-btn--sm"
                onClick={(event) => handleJiraLinkClick(event, details.jiraBrowseUrl)}
              >
                <ExternalLinkIcon size={13} />
                Open in Jira
              </a>
            ) : null}
            <button
              type="button"
              className="tl-btn tl-btn--ghost tl-btn--sm"
              onClick={onClose}
              aria-label="Close issue details"
            >
              <CloseIcon size={16} />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="tl-drawer__body">
          {/* Core Issue Metadata */}
          <section className="tl-drawer__section" aria-label="Issue metadata">
            <div className="tl-drawer__meta-grid">
              <div className="tl-drawer__meta-item">
                <span className="tl-meta-item__label">Issue Type</span>
                <span className="tl-meta-item__val">{details.issueType}</span>
              </div>
              <div className="tl-drawer__meta-item">
                <span className="tl-meta-item__label">Status</span>
                <div>
                  <StatusBadge
                    label={details.status}
                    tone={details.statusCategory === 'done' ? 'Ready' : 'Info'}
                  />
                </div>
              </div>
              <div className="tl-drawer__meta-item">
                <span className="tl-meta-item__label">Priority</span>
                <div>
                  {details.priority ? (
                    <StatusBadge label={details.priority} />
                  ) : (
                    <span className="tl-risk-sub">None</span>
                  )}
                </div>
              </div>
              <div className="tl-drawer__meta-item">
                <span className="tl-meta-item__label">Assignee</span>
                <span className="tl-meta-item__val">
                  {details.assigneeDisplayName || <span className="tl-risk-sub">Unassigned</span>}
                </span>
              </div>
              <div className="tl-drawer__meta-item">
                <span className="tl-meta-item__label">Due Date</span>
                <span className="tl-meta-item__val tl-tabular">
                  {details.dueDate || <span className="tl-risk-sub">Not set</span>}
                </span>
              </div>
              <div className="tl-drawer__meta-item">
                <span className="tl-meta-item__label">Release / Fix Version</span>
                <div>
                  {details.fixVersions.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {details.fixVersions.map((fv) => (
                        <StatusBadge key={fv.id} label={fv.name} tone="Neutral" />
                      ))}
                    </div>
                  ) : (
                    <span className="tl-risk-sub">None assigned</span>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Description */}
          <section className="tl-drawer__section" aria-labelledby="tl-drawer-desc-heading">
            <h3 id="tl-drawer-desc-heading" className="tl-drawer__section-title">
              Description
            </h3>
            {details.description ? (
              <p className="tl-drawer__description">{details.description}</p>
            ) : (
              <p className="tl-risk-sub" style={{ margin: 0 }}>
                No description loaded in the current issue search payload. Use{' '}
                <strong>Open in Jira</strong> to view full issue details in Jira.
              </p>
            )}
          </section>

          {/* Deterministic Jira Risk Intelligence */}
          <section className="tl-drawer__section" aria-labelledby="tl-drawer-risk-heading">
            <div className="tl-drawer__section-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <RiskIcon size={15} />
                <h3 id="tl-drawer-risk-heading" className="tl-drawer__section-title" style={{ margin: 0 }}>
                  Risk Intelligence ({issueRisks.length})
                </h3>
              </div>
              <StatusBadge label="JIRA_REST" tone="JIRA_REST" />
            </div>

            {issueRisks.length === 0 ? (
              <div className="tl-drawer__empty-card">
                No deterministic risks detected for this issue.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {issueRisks.map((risk) => (
                  <article key={risk.id} className="tl-drawer__card">
                    <div className="tl-release-card__head">
                      <strong style={{ fontSize: 13 }}>{risk.title}</strong>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        <StatusBadge label={risk.severity} />
                        <StatusBadge label={risk.categoryLabel} tone="Neutral" />
                      </div>
                    </div>
                    <p style={{ margin: 0, fontSize: 12, color: 'var(--thelivu-text-secondary)' }}>
                      {risk.description}
                    </p>
                    {risk.recommendedAction ? (
                      <div className="tl-drawer__action-note">
                        <strong>Recommended action:</strong> {risk.recommendedAction}
                      </div>
                    ) : null}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span className="tl-risk-sub tl-mono">Rule: {risk.type}</span>
                      <StatusBadge label={risk.source} tone="JIRA_REST" />
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Organizational Context (Teamwork Graph) */}
          <section className="tl-drawer__section" aria-labelledby="tl-drawer-org-heading">
            <div className="tl-drawer__section-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <GraphIcon size={15} />
                <h3 id="tl-drawer-org-heading" className="tl-drawer__section-title" style={{ margin: 0 }}>
                  Organizational Context
                </h3>
              </div>
              <StatusBadge label={orgContext.graphBadge.label} tone={orgContext.graphBadge.tone} />
            </div>

            {orgContext.state === 'LOADING' ? (
              <LoadingState
                message="Loading Teamwork Graph context..."
                detail="Fetching assignee team membership and cross-project workload."
              />
            ) : orgContext.state === 'ERROR' ? (
              <ErrorState
                code={orgContext.error?.code}
                title="Unable to load Teamwork Graph context"
                message={orgContext.graphReason}
                onRetry={onRetryContextGraph}
              />
            ) : orgContext.state === 'UNASSIGNED' ? (
              <div className="tl-drawer__empty-card">
                Issue is currently <strong>Unassigned</strong>. Teamwork Graph user membership and workload queries require an assigned Jira user.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {orgContext.graphReason ? (
                  <p className="tl-risk-sub" style={{ margin: 0 }}>
                    Status detail: {orgContext.graphReason}
                  </p>
                ) : null}

                {/* Team Membership */}
                <div className="tl-drawer__card">
                  <div className="tl-release-card__head">
                    <strong style={{ fontSize: 12 }}>
                      Team Membership ({orgContext.assigneeDisplayName})
                    </strong>
                    <StatusBadge
                      label={
                        orgContext.teamStatus === 'AVAILABLE'
                          ? 'TEAMWORK_GRAPH'
                          : orgContext.teamStatus === 'PARTIAL'
                          ? 'PARTIAL GRAPH DATA'
                          : orgContext.teamStatus === 'NOT_CONFIGURED'
                          ? 'NOT CONFIGURED'
                          : 'UNAVAILABLE'
                      }
                      tone={
                        orgContext.teamStatus === 'AVAILABLE'
                          ? 'TEAMWORK_GRAPH'
                          : orgContext.teamStatus === 'PARTIAL'
                          ? 'At Risk'
                          : orgContext.teamStatus === 'NOT_CONFIGURED'
                          ? 'Neutral'
                          : 'Blocked'
                      }
                    />
                  </div>

                  {orgContext.teamStatus !== 'AVAILABLE' && orgContext.teamStatus !== 'PARTIAL' ? (
                    <p className="tl-risk-sub" style={{ margin: 0 }}>
                      {orgContext.teamError ||
                        'Team membership data could not be retrieved from Teamwork Graph (unknown, not confirmed zero).'}
                    </p>
                  ) : orgContext.teams.length === 0 ? (
                    <p className="tl-risk-sub" style={{ margin: 0 }}>
                      No accessible Atlassian Team memberships returned for {orgContext.assigneeDisplayName}.
                    </p>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {orgContext.teams.map((team) => (
                        <StatusBadge key={team.id} label={team.displayName} tone="Accent" />
                      ))}
                    </div>
                  )}
                </div>

                {/* Cross-Project Workload */}
                <div className="tl-drawer__card">
                  <div className="tl-release-card__head">
                    <strong style={{ fontSize: 12 }}>Cross-Project Workload</strong>
                    <StatusBadge
                      label={
                        orgContext.workloadStatus === 'AVAILABLE'
                          ? 'TEAMWORK_GRAPH'
                          : orgContext.workloadStatus === 'PARTIAL'
                          ? 'PARTIAL GRAPH DATA'
                          : orgContext.workloadStatus === 'NOT_CONFIGURED'
                          ? 'NOT CONFIGURED'
                          : 'UNAVAILABLE'
                      }
                      tone={
                        orgContext.workloadStatus === 'AVAILABLE'
                          ? 'TEAMWORK_GRAPH'
                          : orgContext.workloadStatus === 'PARTIAL'
                          ? 'At Risk'
                          : orgContext.workloadStatus === 'NOT_CONFIGURED'
                          ? 'Neutral'
                          : 'Blocked'
                      }
                    />
                  </div>

                  {!orgContext.workload || orgContext.workload.unavailable ? (
                    <p className="tl-risk-sub" style={{ margin: 0 }}>
                      {orgContext.workloadError ||
                        'Cross-project workload unavailable; missing data is not treated as zero workload.'}
                    </p>
                  ) : (
                    <>
                      <div className="tl-drawer__workload-row">
                        <span>
                          Total assigned: <strong>{orgContext.workload.totalAssigned ?? '—'}</strong>
                        </span>
                        <span>
                          Active: <strong>{orgContext.workload.activeAssigned ?? '—'}</strong>
                        </span>
                        <span>
                          Other projects (active):{' '}
                          <strong>{orgContext.workload.otherProjectActive ?? '—'}</strong>
                        </span>
                      </div>

                      {!orgContext.workload.isComplete ? (
                        <p className="tl-risk-sub" style={{ margin: 0 }}>
                          Partial retrieval: counts reflect recovered pages only and may exclude inaccessible or paginated items.
                        </p>
                      ) : null}

                      {orgContext.otherProjectWorkItems.length > 0 ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                          {orgContext.otherProjectWorkItems.slice(0, 6).map((item) => {
                            const href = resolveJiraBrowseUrl(item.webUrl, item.key, siteUrl);
                            return href ? (
                              <a
                                key={item.id}
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="tl-issue-key tl-issue-link"
                                onClick={(event) => handleJiraLinkClick(event, href)}
                              >
                                {item.key}
                              </a>
                            ) : (
                              <span key={item.id} className="tl-issue-key">
                                {item.key || item.id}
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="tl-risk-sub" style={{ margin: 0 }}>
                          Confirmed zero active assigned items in other projects.
                        </p>
                      )}
                    </>
                  )}
                </div>

                {/* Relevant Teamwork Graph Insights */}
                {orgContext.insights.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span className="tl-chat-sublist__title">Teamwork Graph Signals</span>
                    {orgContext.insights.map((insight) => (
                      <article key={insight.id} className="tl-drawer__card">
                        <div className="tl-release-card__head">
                          <strong style={{ fontSize: 12 }}>{insight.title}</strong>
                          <StatusBadge
                            label={insight.source || 'TEAMWORK_GRAPH'}
                            tone="TEAMWORK_GRAPH"
                          />
                        </div>
                        <p style={{ margin: 0, fontSize: 12, color: 'var(--thelivu-text-secondary)' }}>
                          {insight.description}
                        </p>
                        {insight.recommendation ? (
                          <div className="tl-drawer__action-note">
                            <strong>Suggestion:</strong> {insight.recommendation}
                          </div>
                        ) : null}
                      </article>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </section>

          {/* Linked Issues if present */}
          {details.issueLinks.length > 0 ? (
            <section className="tl-drawer__section" aria-labelledby="tl-drawer-links-heading">
              <h3 id="tl-drawer-links-heading" className="tl-drawer__section-title">
                Jira Issue Links ({details.issueLinks.length})
              </h3>
              <ul className="tl-checklist">
                {details.issueLinks.map((link, idx) => {
                  const target = link.inwardIssue || link.outwardIssue;
                  const label = link.inwardIssue ? link.inwardLabel : link.outwardLabel;
                  return (
                    <li key={link.id || idx} className="tl-checklist__item">
                      <span>
                        <span className="tl-risk-sub" style={{ marginRight: 6 }}>
                          {label || link.typeName}:
                        </span>
                        <span className="tl-issue-key">{target?.key || 'Unknown'}</span>
                      </span>
                      <span className="tl-risk-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 240 }}>
                        {target?.summary || ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>

        {/* Footer */}
        <footer className="tl-drawer__footer">
          <button type="button" className="tl-btn tl-btn--sm" onClick={onClose}>
            Close
          </button>
          {details.jiraBrowseUrl ? (
            <a
              href={details.jiraBrowseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tl-btn tl-btn--primary tl-btn--sm"
              onClick={(event) => handleJiraLinkClick(event, details.jiraBrowseUrl)}
            >
              <ExternalLinkIcon size={13} />
              Open in Jira
            </a>
          ) : null}
        </footer>
      </aside>
    </div>
  );
}
