import React, { useCallback, useEffect, useState } from 'react';
import { events, invoke, view } from '@forge/bridge';
import { BrandMark } from '../components/BrandMark';
import { StatusBadge } from '../components/StatusBadge';
import { GraphIcon, RefreshIcon, RiskIcon } from '../components/Icons';

const TWG_STATUS_BADGE_MAP = {
  AVAILABLE: 'LIVE TEAMWORK GRAPH',
  PARTIAL: 'PARTIAL GRAPH DATA',
  UNAVAILABLE: 'TEAMWORK GRAPH UNAVAILABLE',
  NOT_CONFIGURED: 'TEAMWORK GRAPH NOT CONFIGURED',
};

/**
 * Compact THELIVU (தெளிவு) Jira Issue Panel (Phase 3C — Live Jira + Teamwork Graph).
 *
 * Forge Integration Notes:
 * - Preserves `invoke('fetchLabels')` and `events.on('JIRA_ISSUE_CHANGED', ...)`.
 * - Preserves `invoke('getIssueRiskContext')` (Phase 2 deterministic rules).
 * - Adds `invoke('getIssueContextGraph')` to show the assignee's Atlassian Teams
 *   and cross-project assigned work count from Teamwork Graph.
 */
function App() {
  const [labels, setLabels] = useState(null);
  const [labelsLoading, setLabelsLoading] = useState(true);
  const [labelsError, setLabelsError] = useState('');

  const [riskContext, setRiskContext] = useState(null);
  const [riskLoading, setRiskLoading] = useState(true);
  const [riskError, setRiskError] = useState('');

  const [graphContext, setGraphContext] = useState(null);
  const [graphLoading, setGraphLoading] = useState(true);
  const [graphError, setGraphError] = useState('');

  const [issueKey, setIssueKey] = useState('');

  const loadIssuePanelData = useCallback(() => {
    setLabelsLoading(true);
    setLabelsError('');
    setRiskLoading(true);
    setRiskError('');
    setGraphLoading(true);
    setGraphError('');

    invoke('fetchLabels')
      .then((result) => {
        setLabels(Array.isArray(result) ? result : []);
        setLabelsLoading(false);
      })
      .catch((err) => {
        console.error('Failed to get label', err);
        setLabelsError(
          err && err.message
            ? err.message
            : 'Unable to load Jira issue labels from Forge resolver.'
        );
        setLabelsLoading(false);
      });

    invoke('getIssueRiskContext')
      .then((response) => {
        if (!response || response.ok === false) {
          setRiskContext(null);
          setRiskError(
            response?.error?.message || 'Unable to retrieve issue risk context from Jira.'
          );
          setRiskLoading(false);
          return;
        }
        setRiskContext({
          issue: response.issue,
          risks: Array.isArray(response.risks) ? response.risks : [],
        });
        setRiskLoading(false);
      })
      .catch((err) => {
        setRiskContext(null);
        setRiskError(
          err && err.message
            ? err.message
            : 'Unable to invoke getIssueRiskContext Forge resolver.'
        );
        setRiskLoading(false);
      });

    invoke('getIssueContextGraph')
      .then((response) => {
        if (!response || response.ok === false) {
          setGraphContext(null);
          setGraphError(
            response?.error?.message || 'Unable to retrieve Teamwork Graph context.'
          );
          setGraphLoading(false);
          return;
        }
        setGraphContext(response);
        setGraphLoading(false);
      })
      .catch((err) => {
        setGraphContext(null);
        setGraphError(
          err && err.message
            ? err.message
            : 'Unable to invoke getIssueContextGraph Forge resolver.'
        );
        setGraphLoading(false);
      });
  }, []);

  useEffect(() => {
    if (view && typeof view.getContext === 'function') {
      view
        .getContext()
        .then((ctx) => {
          const key = ctx?.extension?.issue?.key;
          if (key) {
            setIssueKey(key);
          }
        })
        .catch(() => {
          // Ignore when running outside Jira host iframe
        });
    }

    loadIssuePanelData();

    const subscription = events.on('JIRA_ISSUE_CHANGED', () => {
      loadIssuePanelData();
    });

    return () => {
      subscription.then((sub) => sub.unsubscribe());
    };
  }, [loadIssuePanelData]);

  const activeIssue = riskContext?.issue || null;
  const detectedRisks = riskContext?.risks || [];
  const assigneeProfile = graphContext?.assigneeProfiles?.[0] || null;
  const twgStatus = graphError
    ? 'UNAVAILABLE'
    : graphContext?.availability?.status || 'NOT_CONFIGURED';

  return (
    <div className="tl-issue-panel">
      {/* Shared Brand Identity Header */}
      <header className="tl-issue-header">
        <BrandMark variant="light" compact />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {issueKey ? <span className="tl-issue-key">{issueKey}</span> : null}
          <StatusBadge label="LIVE JIRA DATA" tone="LIVE JIRA DATA" />
        </div>
      </header>

      {/* Live Jira Issue Labels (from existing `fetchLabels` Forge resolver) */}
      <section className="tl-issue-section" aria-labelledby="tl-issue-labels-title">
        <div className="tl-issue-section__head">
          <h2 id="tl-issue-labels-title" className="tl-issue-section__title">
            Issue Labels
          </h2>
          <StatusBadge label="JIRA_REST" />
        </div>

        {labelsLoading ? (
          <div className="tl-issue-loading" role="status">
            <span className="tl-spinner tl-spinner--sm" />
            <span>Loading issue labels...</span>
          </div>
        ) : labelsError ? (
          <div className="tl-issue-error" role="alert">
            <span>{labelsError}</span>
            <button type="button" className="tl-btn tl-btn--sm" onClick={loadIssuePanelData}>
              <RefreshIcon size={12} />
              Retry
            </button>
          </div>
        ) : !labels || labels.length === 0 ? (
          <div className="tl-issue-empty">No Jira labels are currently set on this issue.</div>
        ) : (
          <div className="tl-issue-labels">
            {labels.map((label) => (
              <StatusBadge key={label} label={label} tone="Neutral" />
            ))}
          </div>
        )}
      </section>

      {/* Live Deterministic Release-Risk Context */}
      <section className="tl-issue-section" aria-labelledby="tl-issue-risk-title">
        <div className="tl-issue-section__head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <RiskIcon size={14} />
            <h2 id="tl-issue-risk-title" className="tl-issue-section__title">
              Release-Risk Context
            </h2>
          </div>
          {!riskLoading && !riskError ? (
            <StatusBadge
              label={detectedRisks.length > 0 ? `${detectedRisks.length} Risk(s)` : 'Clear'}
              tone={detectedRisks.length > 0 ? 'At Risk' : 'Ready'}
            />
          ) : null}
        </div>

        {riskLoading ? (
          <div className="tl-issue-loading" role="status">
            <span className="tl-spinner tl-spinner--sm" />
            <span>Evaluating issue delivery risks...</span>
          </div>
        ) : riskError ? (
          <div className="tl-issue-error" role="alert">
            <span>{riskError}</span>
            <button type="button" className="tl-btn tl-btn--sm" onClick={loadIssuePanelData}>
              <RefreshIcon size={12} />
              Retry
            </button>
          </div>
        ) : activeIssue ? (
          <>
            <div className="tl-issue-kv">
              <div className="tl-issue-kv__item">
                <span className="tl-issue-kv__label">Fix Versions</span>
                <span className="tl-issue-kv__value">
                  {activeIssue.fixVersions.length > 0
                    ? activeIssue.fixVersions.map((fv) => fv.name).join(', ')
                    : 'None'}
                </span>
              </div>
              <div className="tl-issue-kv__item">
                <span className="tl-issue-kv__label">Due Date</span>
                <span className="tl-issue-kv__value tl-tabular">
                  {activeIssue.dueDate || 'Not set'}
                </span>
              </div>
            </div>

            {detectedRisks.length === 0 ? (
              <div className="tl-issue-empty">
                No deterministic delivery risks detected for this issue.
              </div>
            ) : (
              <div className="tl-issue-labels">
                {detectedRisks.map((risk) => (
                  <StatusBadge
                    key={risk.id}
                    label={`${risk.title} (${risk.severity})`}
                    tone={risk.severity}
                  />
                ))}
              </div>
            )}
          </>
        ) : null}
      </section>

      {/* Live Teamwork Graph Organizational Context */}
      <section className="tl-issue-section" aria-labelledby="tl-issue-graph-title">
        <div className="tl-issue-section__head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <GraphIcon size={14} />
            <h2 id="tl-issue-graph-title" className="tl-issue-section__title">
              Teamwork Graph Context
            </h2>
          </div>
          {!graphLoading ? (
            <StatusBadge label={TWG_STATUS_BADGE_MAP[twgStatus] || 'TEAMWORK GRAPH NOT CONFIGURED'} />
          ) : null}
        </div>

        {graphLoading ? (
          <div className="tl-issue-loading" role="status">
            <span className="tl-spinner tl-spinner--sm" />
            <span>Loading assignee teams and workload...</span>
          </div>
        ) : graphError || twgStatus === 'UNAVAILABLE' ? (
          <div className="tl-issue-error" role="alert">
            <span>
              {graphError ||
                graphContext?.availability?.reason ||
                'Teamwork Graph unavailable.'}
            </span>
            <button type="button" className="tl-btn tl-btn--sm" onClick={loadIssuePanelData}>
              <RefreshIcon size={12} />
              Retry
            </button>
          </div>
        ) : !assigneeProfile ? (
          <div className="tl-issue-empty">
            {graphContext?.availability?.reason ||
              'Issue is currently unassigned; no Teamwork Graph assignee context available.'}
          </div>
        ) : (
          <>
            <div className="tl-issue-kv">
              <div className="tl-issue-kv__item">
                <span className="tl-issue-kv__label">Assignee</span>
                <span className="tl-issue-kv__value">{assigneeProfile.displayName}</span>
              </div>
              <div className="tl-issue-kv__item">
                <span className="tl-issue-kv__label">Assigned Work (Active / Total)</span>
                <span className="tl-issue-kv__value tl-tabular">
                  {assigneeProfile.workload?.unavailable
                    ? 'Unavailable'
                    : `${assigneeProfile.workload.activeAssigned} / ${assigneeProfile.workload.totalAssigned} (${assigneeProfile.workload.otherProjectAssigned} other proj.)`}
                </span>
              </div>
            </div>

            {assigneeProfile.teams.length > 0 ? (
              <div className="tl-issue-labels">
                {assigneeProfile.teams.map((team) => (
                  <StatusBadge key={team.id} label={`Team: ${team.displayName}`} tone="Accent" />
                ))}
              </div>
            ) : (
              <div className="tl-issue-empty">
                No Atlassian Team memberships returned for {assigneeProfile.displayName}.
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

export default App;
