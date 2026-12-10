import React, { useState } from 'react';
import { CloseIcon } from './Icons';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';

const STATUS_FILTERS = ['All', 'Ready', 'At Risk', 'Blocked', 'Released', 'Archived'];

/**
 * Modal displaying live Jira version details, associated issues, and detected risks.
 */
function ReleaseDetailModal({ release, onClose, siteUrl }) {
  if (!release) {
    return null;
  }

  return (
    <div
      className="tl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tl-release-modal-title"
      onClick={onClose}
    >
      <div className="tl-modal" onClick={(event) => event.stopPropagation()}>
        <div className="tl-modal__header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <StatusBadge label={release.status} />
              <StatusBadge label="LIVE JIRA DATA" tone="LIVE JIRA DATA" />
            </div>
            <h3 id="tl-release-modal-title" className="tl-card__title">
              {release.name}
            </h3>
            <p className="tl-card__subtitle">
              {release.projectName || release.projectKey} · Start:{' '}
              {release.startDate || 'Not set'} · Release date: {release.releaseDate || 'Not set'}
            </p>
          </div>
          <button
            type="button"
            className="tl-btn tl-btn--ghost tl-btn--sm"
            onClick={onClose}
            aria-label="Close release details"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="tl-modal__body">
          <p style={{ margin: 0, fontSize: 13, color: 'var(--thelivu-text-secondary)' }}>
            {release.description || 'No version description provided in Jira.'}
          </p>

          <div>
            <h4 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 600 }}>
              Associated Issues ({release.associatedIssues.length})
            </h4>
            {release.associatedIssues.length === 0 ? (
              <p className="tl-risk-sub" style={{ margin: 0 }}>
                No loaded Jira issues reference this release via <code>fixVersions</code>.
              </p>
            ) : (
              <ul className="tl-checklist">
                {release.associatedIssues.slice(0, 8).map((issue) => {
                  const href = resolveJiraBrowseUrl(issue.issueUrl, issue.key, siteUrl);
                  return (
                    <li key={issue.id} className="tl-checklist__item">
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        {href ? (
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
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {issue.summary}
                        </span>
                      </span>
                      <StatusBadge
                        label={issue.status}
                        tone={issue.statusCategory === 'done' ? 'Ready' : 'Info'}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="tl-modal__footer">
          <span style={{ marginRight: 'auto', fontSize: 12, color: 'var(--thelivu-text-muted)' }}>
            Open risks: {release.openRiskCount} · Unresolved issues: {release.unresolvedIssueCount}
          </span>
          <button type="button" className="tl-btn tl-btn--primary tl-btn--sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Release Readiness panel powered by actual Jira project versions (`/versions`).
 */
export function ReleaseReadinessPanel({
  releases,
  loading,
  error,
  onRetry,
  selectedReleaseId,
  onSelectRelease,
  onResetFilters,
  siteUrl,
  totalUnfilteredCount,
}) {
  const [statusFilter, setStatusFilter] = useState('All');
  const [modalRelease, setModalRelease] = useState(null);

  const visibleReleases =
    statusFilter === 'All'
      ? releases
      : releases.filter((release) => release.status === statusFilter);

  return (
    <section className="tl-card" aria-labelledby="tl-release-readiness-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h3 id="tl-release-readiness-heading" className="tl-card__title">
              Release Readiness
            </h3>
            {!loading && !error ? (
              <StatusBadge label="LIVE JIRA DATA" tone="LIVE JIRA DATA" />
            ) : null}
          </div>
          <p className="tl-card__subtitle">
            Actual Jira project versions with release dates, unresolved scope, and deterministic risk signals.
          </p>
        </div>

        <div className="tl-filter-group" role="group" aria-label="Filter releases by status">
          {STATUS_FILTERS.map((status) => (
            <button
              key={status}
              type="button"
              className={`tl-filter-pill ${statusFilter === status ? 'tl-filter-pill--active' : ''}`}
              onClick={() => setStatusFilter(status)}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      <div className="tl-card__body">
        {loading ? (
          <LoadingState
            message="Loading project releases..."
            detail="Fetching versions from Jira Cloud REST API."
          />
        ) : error ? (
          <ErrorState
            code={error.code}
            title="Unable to retrieve project releases"
            message={error.message}
            onRetry={onRetry}
          />
        ) : visibleReleases.length === 0 ? (
          totalUnfilteredCount === 0 ? (
            <EmptyState
              title="No releases available"
              message="This Jira project does not have any versions configured yet."
            />
          ) : (
            <EmptyState
              title="No matching releases"
              message="No project releases match the current search query or status filter."
              actionLabel="Reset release filter"
              onAction={() => {
                setStatusFilter('All');
                if (onResetFilters) {
                  onResetFilters();
                }
              }}
            />
          )
        ) : (
          <div className="tl-release-grid">
            {visibleReleases.map((release) => {
              const isSelected = String(selectedReleaseId) === String(release.id);
              return (
                <article
                  key={release.id}
                  className={`tl-release-card ${isSelected ? 'tl-release-card--selected' : ''}`}
                >
                  <div className="tl-release-card__head">
                    <div>
                      <h4 className="tl-release-card__name">{release.name}</h4>
                      <p className="tl-release-card__project">
                        {release.projectName || release.projectKey}
                      </p>
                    </div>
                    <StatusBadge label={release.status} />
                  </div>

                  <div className="tl-release-card__meta">
                    <div>
                      <div className="tl-meta-item__label">Release Date</div>
                      <div className="tl-meta-item__val tl-tabular">
                        {release.releaseDate || 'Not set'}
                      </div>
                    </div>
                    <div>
                      <div className="tl-meta-item__label">Open Risks</div>
                      <div className="tl-meta-item__val tl-tabular">{release.openRiskCount}</div>
                    </div>
                  </div>

                  <div className="tl-release-card__foot">
                    <button
                      type="button"
                      className={`tl-btn tl-btn--sm ${isSelected ? 'tl-btn--primary' : ''}`}
                      aria-pressed={isSelected}
                      onClick={() =>
                        onSelectRelease(isSelected ? 'all' : String(release.id))
                      }
                    >
                      {isSelected ? 'Clear Scope' : 'Scope Dashboard'}
                    </button>
                    <button
                      type="button"
                      className="tl-btn tl-btn--sm"
                      onClick={() => setModalRelease(release)}
                    >
                      View Details
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <ReleaseDetailModal
        release={modalRelease}
        onClose={() => setModalRelease(null)}
        siteUrl={siteUrl}
      />
    </section>
  );
}
