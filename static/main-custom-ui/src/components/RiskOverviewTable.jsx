import React, { useState } from 'react';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';
import { enrichRiskWithExplanation } from '../utils/riskExplainability';

const SEVERITY_FILTERS = ['All', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

const RULE_CATEGORY_LABELS = {
  OVERDUE_ISSUE: 'Schedule',
  UNASSIGNED_CRITICAL_WORK: 'Ownership',
  BLOCKED_WORK: 'Dependency',
  INCOMPLETE_RELEASE_SCOPE: 'Release Scope',
  MISSING_DELIVERY_DATE: 'Planning',
};

/**
 * Risk Overview table & Explainable Risk Intelligence cards populated by THELIVU's
 * deterministic risk detection engine (`riskEngine.js`).
 */
export function RiskOverviewTable({
  risks,
  issues = [],
  loading,
  error,
  onRetry,
  totalIssuesCount,
  onResetFilters,
  onSelectIssueKey,
  siteUrl,
}) {
  const [severityFilter, setSeverityFilter] = useState('All');
  const [viewMode, setViewMode] = useState('table'); // 'table' | 'cards'

  const visibleRisks =
    severityFilter === 'All'
      ? risks
      : risks.filter((risk) => risk.severity === severityFilter);

  const renderIssueKey = (riskItem) => {
    if (typeof onSelectIssueKey === 'function') {
      return (
        <button
          type="button"
          className="tl-issue-key tl-issue-key-btn"
          style={{ width: 'fit-content' }}
          onClick={() => onSelectIssueKey(riskItem.issueKey)}
        >
          {riskItem.issueKey}
        </button>
      );
    }

    const href = resolveJiraBrowseUrl(riskItem.issueUrl, riskItem.issueKey, siteUrl);
    return href ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="tl-issue-key tl-issue-link"
        style={{ width: 'fit-content' }}
        onClick={(event) => handleJiraLinkClick(event, href)}
      >
        {riskItem.issueKey}
      </a>
    ) : (
      <span className="tl-issue-key" style={{ width: 'fit-content' }}>
        {riskItem.issueKey}
      </span>
    );
  };

  return (
    <section className="tl-card" aria-labelledby="tl-risk-overview-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 id="tl-risk-overview-heading" className="tl-card__title">
              Jira Delivery Risks
            </h3>
            {!loading && !error ? (
              <StatusBadge label="LIVE JIRA DATA" tone="LIVE JIRA DATA" />
            ) : null}
          </div>
          <p className="tl-card__subtitle">
            Deterministic delivery risks detected from live Jira issues, links, dates, and fix versions.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="tl-filter-group" role="group" aria-label="Risk display mode">
            <button
              type="button"
              className={`tl-filter-pill ${viewMode === 'table' ? 'tl-filter-pill--active' : ''}`}
              onClick={() => setViewMode('table')}
            >
              Table
            </button>
            <button
              type="button"
              className={`tl-filter-pill ${viewMode === 'cards' ? 'tl-filter-pill--active' : ''}`}
              onClick={() => setViewMode('cards')}
            >
              Explain Rules
            </button>
          </div>

          <div className="tl-filter-group" role="group" aria-label="Filter risks by severity">
            {SEVERITY_FILTERS.map((severity) => (
              <button
                key={severity}
                type="button"
                className={`tl-filter-pill ${
                  severityFilter === severity ? 'tl-filter-pill--active' : ''
                }`}
                onClick={() => setSeverityFilter(severity)}
              >
                {severity === 'All' ? 'All' : severity}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="tl-card__body">
          <LoadingState
            message="Analysing Jira issues for delivery risks..."
            detail="Running deterministic rules across retrieved issues."
          />
        </div>
      ) : error ? (
        <div className="tl-card__body">
          <ErrorState
            code={error.code}
            title="Unable to retrieve data for risk analysis"
            message={error.message}
            onRetry={onRetry}
          />
        </div>
      ) : totalIssuesCount === 0 ? (
        <div className="tl-card__body">
          <EmptyState
            title="No data available"
            message="The selected project has no Jira issues to analyse."
          />
        </div>
      ) : visibleRisks.length === 0 ? (
        <div className="tl-card__body">
          {risks.length === 0 ? (
            <EmptyState
              tone="success"
              title="No risks detected"
              message={`Evaluated ${totalIssuesCount} Jira issue${totalIssuesCount === 1 ? '' : 's'} against all deterministic rules with zero active delivery risks.`}
            />
          ) : (
            <EmptyState
              title="No risks match active filter"
              message="Adjust the severity filter or search query to view detected risks."
              actionLabel="Show all risks"
              onAction={() => {
                setSeverityFilter('All');
                if (onResetFilters) {
                  onResetFilters();
                }
              }}
            />
          )}
        </div>
      ) : viewMode === 'cards' ? (
        <div className="tl-card__body">
          <div className="tl-risk-explain-grid">
            {visibleRisks.map((item) => {
              const exp = enrichRiskWithExplanation(item, issues);
              return (
                <article key={item.id} className="tl-release-card">
                  <div className="tl-release-card__head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      {renderIssueKey(item)}
                      <StatusBadge label={item.severity} />
                      <StatusBadge
                        label={RULE_CATEGORY_LABELS[item.type] || 'Delivery'}
                        tone="Neutral"
                      />
                    </div>
                    <StatusBadge label="JIRA_REST" tone="JIRA_REST" />
                  </div>

                  <div>
                    <strong style={{ fontSize: 13 }}>{exp.ruleLabel}</strong>
                    <p className="tl-risk-sub" style={{ margin: '3px 0 0' }}>
                      {item.issueSummary}
                    </p>
                  </div>

                  <div className="tl-explain-rows">
                    <div>
                      <span className="tl-chat-sublist__title">Why triggered: </span>
                      <span>{exp.whyTriggered}</span>
                    </div>
                    <div>
                      <span className="tl-chat-sublist__title">Rule condition: </span>
                      <span>{exp.triggerCondition}</span>
                    </div>
                    <div>
                      <span className="tl-chat-sublist__title">Delivery impact: </span>
                      <span>{exp.deliveryImpact}</span>
                    </div>
                  </div>

                  {exp.supportingFields ? (
                    <div className="tl-drawer__workload-row" style={{ fontSize: 11 }}>
                      <span>Status: <strong>{exp.supportingFields.status}</strong></span>
                      <span>Priority: <strong>{exp.supportingFields.priority}</strong></span>
                      <span>Due: <strong>{exp.supportingFields.dueDate}</strong></span>
                      <span>Owner: <strong>{exp.supportingFields.assignee}</strong></span>
                    </div>
                  ) : null}

                  <div className="tl-drawer__action-note">
                    <strong>Recommended action:</strong> {exp.correctiveAction}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="tl-table-wrap">
          <table className="tl-table">
            <thead>
              <tr>
                <th scope="col">Risk</th>
                <th scope="col">Category</th>
                <th scope="col">Related issue</th>
                <th scope="col">Severity</th>
                <th scope="col">Rule</th>
                <th scope="col">Recommended action</th>
              </tr>
            </thead>
            <tbody>
              {visibleRisks.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="tl-risk-title">{item.title}</div>
                    <div className="tl-risk-sub">{item.description}</div>
                  </td>
                  <td>
                    <StatusBadge
                      label={RULE_CATEGORY_LABELS[item.type] || 'Delivery'}
                      tone="Neutral"
                    />
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {renderIssueKey(item)}
                      <span className="tl-risk-sub">{item.issueSummary}</span>
                    </div>
                  </td>
                  <td>
                    <StatusBadge label={item.severity} />
                  </td>
                  <td>
                    <code style={{ fontSize: 11 }}>{item.type}</code>
                  </td>
                  <td style={{ maxWidth: 280, color: 'var(--thelivu-text-secondary)' }}>
                    {item.recommendedAction}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
