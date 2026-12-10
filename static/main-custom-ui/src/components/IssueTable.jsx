import React from 'react';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';

/**
 * Displays actual Jira issues for the active project and optional release filter,
 * with working links back to each Jira issue and token-based pagination support.
 */
export function IssueTable({
  issues,
  loading,
  loadingMore,
  error,
  paginationError = null,
  hasNextPage,
  onLoadMore,
  onRetry,
  onResetFilters,
  onSelectIssue,
  selectedIssueKey = null,
  siteUrl,
  totalUnfilteredCount,
}) {
  const interactive = typeof onSelectIssue === 'function';

  const handleRowClick = (event, issue) => {
    if (!interactive) {
      return;
    }
    // Avoid double-triggering or stealing clicks from unrelated explicit links/buttons
    if (event.target && typeof event.target.closest === 'function') {
      const blockingControl = event.target.closest('a[href], button:not([data-issue-drawer-trigger])');
      if (blockingControl) {
        return;
      }
    }
    onSelectIssue(issue);
  };

  const handleRowKeyDown = (event, issue) => {
    if (!interactive) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelectIssue(issue);
    }
  };

  return (
    <section className="tl-card" aria-labelledby="tl-issue-table-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h3 id="tl-issue-table-heading" className="tl-card__title">
              Project Issues
            </h3>
            {!loading && !error ? (
              <StatusBadge label={`${issues.length} shown`} tone="Neutral" />
            ) : null}
          </div>
          <p className="tl-card__subtitle">
            Live Jira work items retrieved via <code>/rest/api/3/search/jql</code> under your Jira permissions.
          </p>
        </div>

        {hasNextPage && !loading && !error ? (
          <button
            type="button"
            className="tl-btn tl-btn--sm"
            onClick={onLoadMore}
            disabled={loadingMore}
          >
            {loadingMore ? 'Loading more...' : 'Load more issues'}
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="tl-card__body">
          <LoadingState
            message="Loading Jira issues..."
            detail="Querying project issues and evaluating deterministic delivery risk rules."
          />
        </div>
      ) : error ? (
        <div className="tl-card__body">
          <ErrorState
            code={error.code}
            title="Unable to retrieve Jira issues"
            message={error.message}
            onRetry={onRetry}
          />
        </div>
      ) : issues.length === 0 ? (
        <div className="tl-card__body">
          {totalUnfilteredCount === 0 ? (
            <EmptyState
              title="No issues in this project"
              message="Jira returned zero issues for the selected project."
            />
          ) : (
            <EmptyState
              title="No matching issues"
              message="No loaded Jira issues match the active release or search filter."
              actionLabel="Clear filters"
              onAction={onResetFilters}
            />
          )}
        </div>
      ) : (
        <div className="tl-table-wrap">
          <table className="tl-table">
            <thead>
              <tr>
                <th scope="col">Issue</th>
                <th scope="col">Type</th>
                <th scope="col">Status</th>
                <th scope="col">Priority</th>
                <th scope="col">Assignee</th>
                <th scope="col">Due Date</th>
                <th scope="col">Fix Versions</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((issue) => {
                const isSelected = Boolean(selectedIssueKey && issue.key === selectedIssueKey);
                const href = interactive
                  ? null
                  : resolveJiraBrowseUrl(issue.issueUrl, issue.key, siteUrl);

                const rowClassName = [
                  interactive ? 'tl-table__row--clickable' : '',
                  isSelected ? 'tl-table__row--selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <tr
                    key={issue.id}
                    className={rowClassName || undefined}
                    tabIndex={interactive ? 0 : undefined}
                    aria-selected={interactive ? isSelected : undefined}
                    onClick={(event) => handleRowClick(event, issue)}
                    onKeyDown={(event) => handleRowKeyDown(event, issue)}
                  >
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 3 }}>
                        {interactive ? (
                          <button
                            type="button"
                            data-issue-drawer-trigger="true"
                            className="tl-issue-key tl-issue-key-btn"
                            aria-label={`Inspect details for ${issue.key}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              onSelectIssue(issue);
                            }}
                          >
                            {issue.key}
                          </button>
                        ) : href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="tl-issue-key tl-issue-link"
                            onClick={(event) => handleJiraLinkClick(event, href)}
                          >
                            {issue.key}
                          </a>
                        ) : (
                          <span className="tl-issue-key">{issue.key}</span>
                        )}
                      </div>
                      <div className="tl-risk-title">{issue.summary}</div>
                    </td>
                    <td>{issue.issueType}</td>
                    <td>
                      <StatusBadge
                        label={issue.status}
                        tone={issue.statusCategory === 'done' ? 'Ready' : 'Info'}
                      />
                    </td>
                    <td>
                      {issue.priority ? (
                        <StatusBadge label={issue.priority} />
                      ) : (
                        <span className="tl-risk-sub">None</span>
                      )}
                    </td>
                    <td>
                      {issue.assignee?.displayName ? (
                        issue.assignee.displayName
                      ) : (
                        <span className="tl-risk-sub">Unassigned</span>
                      )}
                    </td>
                    <td className="tl-tabular">
                      {issue.dueDate || <span className="tl-risk-sub">—</span>}
                    </td>
                    <td>
                      {issue.fixVersions && issue.fixVersions.length > 0 ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {issue.fixVersions.map((fv) => (
                            <StatusBadge key={fv.id} label={fv.name} tone="Neutral" />
                          ))}
                        </div>
                      ) : (
                        <span className="tl-risk-sub">None</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {paginationError ? (
            <div className="tl-callout tl-callout--warn" style={{ margin: '10px 12px' }} role="alert">
              <span>
                <strong>Unable to load additional issues:</strong> {paginationError.message}
              </span>
              <button
                type="button"
                className="tl-btn tl-btn--sm"
                onClick={onLoadMore}
                disabled={loadingMore}
              >
                Retry Page
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
