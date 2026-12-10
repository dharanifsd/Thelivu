import React, { useState } from 'react';
import { GraphIcon, UsersIcon } from './Icons';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';

const AVAILABILITY_BADGE_MAP = {
  AVAILABLE: 'LIVE TEAMWORK GRAPH',
  PARTIAL: 'PARTIAL GRAPH DATA',
  UNAVAILABLE: 'TEAMWORK GRAPH UNAVAILABLE',
  NOT_CONFIGURED: 'TEAMWORK GRAPH NOT CONFIGURED',
};

/**
 * Displays the live THELIVU Context Graph:
 * Selected Release -> Jira Issues (JIRA_REST) -> Assignees -> Atlassian Teams & Assigned Work Items (TEAMWORK_GRAPH).
 * Supports highlighting related assignees, Atlassian Teams, and edges when a Phase 3D insight is selected.
 */
export function OrganizationalContext({
  graphData,
  loading,
  error,
  onRetry,
  selectedProjectKey,
  selectedReleaseName,
  selectedInsight,
  onSelectInsight,
  onClearInsight,
  siteUrl,
}) {
  const [expandedAssigneeId, setExpandedAssigneeId] = useState(null);

  const availabilityStatus = error
    ? 'UNAVAILABLE'
    : graphData?.availability?.status || 'NOT_CONFIGURED';
  const statusBadgeLabel =
    AVAILABILITY_BADGE_MAP[availabilityStatus] || 'TEAMWORK GRAPH NOT CONFIGURED';

  const assigneeProfiles = Array.isArray(graphData?.assigneeProfiles)
    ? graphData.assigneeProfiles
    : [];
  const nodes = Array.isArray(graphData?.nodes) ? graphData.nodes : [];
  const edges = Array.isArray(graphData?.edges) ? graphData.edges : [];
  const contextInsights = Array.isArray(graphData?.contextInsights)
    ? graphData.contextInsights
    : [];
  const workloadSummary = graphData?.workloadSummary || {
    totalAssignees: 0,
    totalAssignedWorkItems: 0,
    totalActiveWorkItems: 0,
    totalOtherProjectWorkItems: 0,
    anyPaginationLimited: false,
  };

  const highlightedUsers = new Set(selectedInsight?.relatedUsers || []);
  const highlightedIssueKeys = new Set(selectedInsight?.affectedIssueKeys || []);
  const highlightedTeamIds = new Set(
    (selectedInsight?.relatedTeams || []).map((team) => team.id)
  );

  const scopeLabel = selectedReleaseName
    ? `${selectedProjectKey} · ${selectedReleaseName}`
    : selectedProjectKey || 'No project selected';

  return (
    <section className="tl-card" aria-labelledby="tl-org-context-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 id="tl-org-context-heading" className="tl-card__title">
              Context Graph
            </h3>
            {!loading ? <StatusBadge label={statusBadgeLabel} /> : null}
          </div>
          <p className="tl-card__subtitle">
            Scope: <strong>{scopeLabel}</strong> — Connects release Jira issues (
            <code>JIRA_REST</code>) to assignees, Atlassian Teams, and cross-project assigned work (
            <code>TEAMWORK_GRAPH</code>).
          </p>
        </div>

        {!loading && onRetry ? (
          <button type="button" className="tl-btn tl-btn--sm" onClick={onRetry}>
            Refresh Graph
          </button>
        ) : null}
      </div>

      <div className="tl-card__body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {loading ? (
          <LoadingState
            message="Loading Teamwork Graph context..."
            detail="Querying atlassianUserInTeams and atlassianUserAssignedJiraWorkItems under your Jira user context."
          />
        ) : error ? (
          <ErrorState
            code={error.code}
            title="Unable to retrieve Teamwork Graph context"
            message={error.message}
            onRetry={onRetry}
          />
        ) : availabilityStatus === 'UNAVAILABLE' ? (
          <ErrorState
            code="PERMISSION_DENIED"
            title="Teamwork Graph unavailable"
            message={
              graphData?.availability?.reason ||
              'Teamwork Graph requests failed or required read:graph permissions have not been approved.'
            }
            onRetry={onRetry}
          />
        ) : availabilityStatus === 'NOT_CONFIGURED' || assigneeProfiles.length === 0 ? (
          <EmptyState
            title="Teamwork Graph context not active for current scope"
            message={
              graphData?.availability?.reason ||
              'Select a project or release with at least one assigned Jira issue to retrieve Atlassian Team and workload context.'
            }
          />
        ) : (
          <>
            {/* Partial Data Notice */}
            {availabilityStatus === 'PARTIAL' && graphData?.availability?.reason ? (
              <div className="tl-demo-banner" role="status">
                <div className="tl-demo-banner__left">
                  <GraphIcon size={15} />
                  <span className="tl-demo-banner__title">Partial Graph Data:</span>
                  <span>{graphData.availability.reason}</span>
                </div>
              </div>
            ) : null}

            {/* Insight Highlight Selector & Banner */}
            {contextInsights.length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                  padding: '10px 12px',
                  borderRadius: 'var(--thelivu-radius-md)',
                  border: '1px solid var(--thelivu-accent-border)',
                  backgroundColor: 'var(--thelivu-accent-soft)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--thelivu-accent)' }}>
                    Highlight Insight:
                  </span>
                  {contextInsights.map((ins) => {
                    const active = selectedInsight?.id === ins.id;
                    return (
                      <button
                        key={ins.id}
                        type="button"
                        className={`tl-filter-pill ${active ? 'tl-filter-pill--active' : ''}`}
                        onClick={() => (active ? onClearInsight() : onSelectInsight(ins))}
                      >
                        {ins.affectedIssueKeys.join(', ')} · {ins.type}
                      </button>
                    );
                  })}
                </div>
                {selectedInsight ? (
                  <button type="button" className="tl-btn tl-btn--sm" onClick={onClearInsight}>
                    Clear highlight
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Evidence Summary Row */}
            <div className="tl-metrics-grid">
              <div className="tl-metric-card">
                <span className="tl-metric-card__label">Unique Assignees</span>
                <div className="tl-metric-card__value tl-tabular">
                  {workloadSummary.totalAssignees}
                </div>
                <span className="tl-risk-sub">Source: JIRA_REST</span>
              </div>
              <div className="tl-metric-card">
                <span className="tl-metric-card__label">Total Assigned Work</span>
                <div className="tl-metric-card__value tl-tabular">
                  {workloadSummary.unavailable || workloadSummary.totalAssignedWorkItems === null
                    ? '—'
                    : workloadSummary.totalAssignedWorkItems}
                </div>
                <span className="tl-risk-sub">
                  {workloadSummary.unavailable
                    ? 'Workload unavailable'
                    : workloadSummary.anyPaginationLimited
                    ? 'Pagination capped'
                    : workloadSummary.anyIncompleteWorkload
                    ? 'Partial retrieval'
                    : 'Complete retrieval'}
                </span>
              </div>
              <div className="tl-metric-card">
                <span className="tl-metric-card__label">Active Assigned Work</span>
                <div className="tl-metric-card__value tl-tabular">
                  {workloadSummary.unavailable || workloadSummary.totalActiveWorkItems === null
                    ? '—'
                    : workloadSummary.totalActiveWorkItems}
                </div>
                <span className="tl-risk-sub">Source: TEAMWORK_GRAPH</span>
              </div>
              <div className="tl-metric-card">
                <span className="tl-metric-card__label">Other-Project Work</span>
                <div className="tl-metric-card__value tl-tabular">
                  {workloadSummary.unavailable || workloadSummary.totalOtherProjectWorkItems === null
                    ? '—'
                    : workloadSummary.totalOtherProjectWorkItems}
                </div>
                <span className="tl-risk-sub">Outside {selectedProjectKey}</span>
              </div>
            </div>

            {/* Assignee -> Team -> Cross-Project Work Cards */}
            <div className="tl-projects-grid">
              {assigneeProfiles.map((profile) => {
                const isExpanded = expandedAssigneeId === profile.assigneeNodeId;
                const workload = profile.workload || {};
                const workItems = Array.isArray(profile.assignedWorkItems)
                  ? profile.assignedWorkItems
                  : [];

                const isHighlightedCard = Boolean(
                  selectedInsight &&
                    (highlightedUsers.has(profile.displayName) ||
                      profile.scopedIssueKeys.some((k) => highlightedIssueKeys.has(k)) ||
                      profile.teams.some((t) => highlightedTeamIds.has(t.id)))
                );

                return (
                  <article
                    key={profile.assigneeNodeId}
                    className={`tl-release-card ${isHighlightedCard ? 'tl-highlight-card' : ''}`}
                  >
                    <div className="tl-release-card__head">
                      <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                          <UsersIcon size={15} />
                          <h4 className="tl-release-card__name">{profile.displayName}</h4>
                          {isHighlightedCard ? (
                            <StatusBadge label="Highlighted" tone="Accent" />
                          ) : null}
                        </div>
                        <p className="tl-release-card__project">
                          Scoped issues: {profile.scopedIssueKeys.join(', ')}
                        </p>
                      </div>
                      <StatusBadge label="JIRA_REST" />
                    </div>

                    {/* Atlassian Teams */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <span className="tl-meta-item__label">Atlassian Teams</span>
                        <StatusBadge label="TEAMWORK_GRAPH" />
                      </div>

                      {profile.teamQueryStatus !== 'AVAILABLE' &&
                      profile.teamQueryStatus !== 'PARTIAL' ? (
                        <span className="tl-risk-sub" style={{ color: 'var(--thelivu-blocked-text)' }}>
                          {profile.teamQueryError || 'Unable to retrieve team memberships.'}
                        </span>
                      ) : profile.teams.length === 0 ? (
                        <span className="tl-risk-sub">
                          No Atlassian Team memberships returned for this assignee.
                        </span>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {profile.teams.map((team) => {
                            const teamHighlighted = highlightedTeamIds.has(team.id);
                            return (
                              <StatusBadge
                                key={team.id}
                                label={
                                  teamHighlighted
                                    ? `${team.displayName} (Insight Match)`
                                    : team.displayName
                                }
                                tone={teamHighlighted ? 'Blocked' : 'Accent'}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Cross-Project Workload Counts */}
                    <div className="tl-release-card__meta">
                      <div>
                        <div className="tl-meta-item__label">Assigned (Total / Active)</div>
                        <div className="tl-meta-item__val tl-tabular">
                          {workload.unavailable
                            ? 'Unavailable'
                            : `${workload.totalAssigned} / ${workload.activeAssigned}`}
                        </div>
                      </div>
                      <div>
                        <div className="tl-meta-item__label">Other Projects</div>
                        <div className="tl-meta-item__val tl-tabular">
                          {workload.unavailable
                            ? 'Unavailable'
                            : `${workload.otherProjectAssigned} (${
                                workload.isComplete
                                  ? 'Complete'
                                  : workload.paginationLimited
                                  ? 'Capped'
                                  : 'Partial'
                              })`}
                        </div>
                      </div>
                    </div>

                    {profile.workItemsQueryError ? (
                      <span className="tl-risk-sub" style={{ color: 'var(--thelivu-blocked-text)' }}>
                        {profile.workItemsQueryError}
                      </span>
                    ) : null}

                    <div className="tl-release-card__foot">
                      <span className="tl-risk-sub">
                        {workload.paginationLimited
                          ? 'Pagination cap reached'
                          : `${workItems.length} work item${workItems.length === 1 ? '' : 's'} loaded`}
                      </span>
                      {workItems.length > 0 ? (
                        <button
                          type="button"
                          className="tl-btn tl-btn--sm"
                          onClick={() =>
                            setExpandedAssigneeId(isExpanded ? null : profile.assigneeNodeId)
                          }
                        >
                          {isExpanded ? 'Hide Work Items' : 'View Work Items'}
                        </button>
                      ) : null}
                    </div>

                    {isExpanded && workItems.length > 0 ? (
                      <ul className="tl-checklist">
                        {workItems.slice(0, 10).map((wi) => {
                          const href = resolveJiraBrowseUrl(wi.webUrl, wi.key, siteUrl);
                          return (
                            <li key={wi.id} className="tl-checklist__item">
                              <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                {href ? (
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="tl-issue-key tl-issue-link"
                                    onClick={(event) => handleJiraLinkClick(event, href)}
                                  >
                                    {wi.key || 'Issue'}
                                  </a>
                                ) : (
                                  <span className="tl-issue-key">{wi.key || 'Issue'}</span>
                                )}
                                <span
                                  style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {wi.summary}
                                </span>
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                {wi.isOtherProject ? (
                                  <StatusBadge label="Other Project" tone="At Risk" />
                                ) : null}
                                <StatusBadge
                                  label={wi.status || 'Unknown'}
                                  tone={wi.isActive ? 'Info' : 'Ready'}
                                />
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </article>
                );
              })}
            </div>

            {/* Source-Attributed Relationships Table */}
            <div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 8,
                }}
              >
                <h4 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
                  Source-Attributed Context Edges ({edges.length} edges · {nodes.length} nodes)
                </h4>
              </div>
              <div className="tl-table-wrap">
                <table className="tl-table">
                  <thead>
                    <tr>
                      <th scope="col">From</th>
                      <th scope="col">Relationship</th>
                      <th scope="col">To</th>
                      <th scope="col">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {edges.slice(0, 20).map((edge) => {
                      const fromNode = nodes.find((n) => n.id === edge.from);
                      const toNode = nodes.find((n) => n.id === edge.to);
                      const edgeHighlighted = Boolean(
                        selectedInsight &&
                          ((fromNode?.type === 'JiraWorkItem' &&
                            highlightedIssueKeys.has(fromNode?.metadata?.key)) ||
                            (toNode?.type === 'JiraWorkItem' &&
                              highlightedIssueKeys.has(toNode?.metadata?.key)) ||
                            (fromNode?.type === 'AtlassianUser' &&
                              highlightedUsers.has(fromNode?.label)) ||
                            (toNode?.type === 'AtlassianUser' &&
                              highlightedUsers.has(toNode?.label)) ||
                            highlightedTeamIds.has(edge.to))
                      );

                      return (
                        <tr
                          key={edge.id}
                          className={edgeHighlighted ? 'tl-highlight-row' : undefined}
                        >
                          <td>{fromNode ? fromNode.label : edge.from}</td>
                          <td>
                            <code style={{ fontSize: 11 }}>{edge.relationship}</code>
                          </td>
                          <td>{toNode ? toNode.label : edge.to}</td>
                          <td>
                            <StatusBadge label={edge.source} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
