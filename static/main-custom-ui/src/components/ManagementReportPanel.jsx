import React, { useState } from 'react';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';
import { formatManagementReportMarkdown } from '../utils/riskExplainability';

/**
 * On-demand Management-Ready Release Report panel (Phase 4C).
 * Renders deterministic Jira + Teamwork Graph sections alongside Forge LLM executive
 * framing, separate usage telemetry, drawer-linked issue pills, and clipboard Markdown export.
 */
export function ManagementReportPanel({
  loading,
  error,
  reportResult,
  telemetryText,
  onGenerate,
  renderIssueLinks,
}) {
  const [copied, setCopied] = useState(false);

  const handleCopyReport = async () => {
    if (!reportResult?.report) return;
    const markdown = formatManagementReportMarkdown(
      reportResult.report,
      reportResult.generatedAt
    );

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdown);
      } else if (typeof document !== 'undefined') {
        const el = document.createElement('textarea');
        el.value = markdown;
        el.setAttribute('readonly', '');
        el.style.position = 'absolute';
        el.style.left = '-9999px';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch (_ignore) {
      setCopied(false);
    }
  };

  if (loading) {
    return (
      <LoadingState
        message="Generating executive release report..."
        detail="Combining deterministic Jira metrics with Forge LLM executive framing."
      />
    );
  }

  if (error) {
    return (
      <ErrorState
        code={error.code}
        title="Unable to generate Management Report"
        message={error.message}
        onRetry={() => onGenerate(true)}
      />
    );
  }

  if (!reportResult?.report) {
    return (
      <EmptyState
        title="Management Release Report ready on demand"
        message="Generate a leadership-ready status summary with deterministic delivery progress, Critical/High unresolved scope, top 3 recommended actions, and copy-to-clipboard Markdown."
        actionLabel="Generate Management Report"
        onAction={() => onGenerate(false)}
      />
    );
  }

  const r = reportResult.report;
  const prog = r.deliveryProgress || {};
  const org = r.organizationalContextSignals || {};
  const comp = r.dataCompleteness || {};

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="tl-report-toolbar">
        <div>
          {telemetryText ? (
            <span className="tl-risk-sub tl-mono">{telemetryText}</span>
          ) : null}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="tl-btn tl-btn--sm"
            onClick={handleCopyReport}
          >
            {copied ? 'Copied Markdown!' : 'Copy Report'}
          </button>
          <button
            type="button"
            className="tl-btn tl-btn--sm"
            onClick={() => onGenerate(false)}
          >
            Regenerate
          </button>
        </div>
      </div>

      {/* Executive Overview & Progress */}
      <div className="tl-ai-summary-box">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
          <strong style={{ fontSize: 13 }}>
            {r.projectInfo?.name || r.projectInfo?.key} · {r.releaseInfo?.name || 'All Releases'}
          </strong>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <StatusBadge label={r.overallAssessment} />
            <StatusBadge label={comp.teamworkGraphStatus || 'NOT_CONFIGURED'} tone={comp.teamworkGraphStatus === 'AVAILABLE' ? 'LIVE TEAMWORK GRAPH' : comp.teamworkGraphStatus === 'PARTIAL' ? 'PARTIAL GRAPH DATA' : comp.teamworkGraphStatus === 'UNAVAILABLE' ? 'TEAMWORK GRAPH UNAVAILABLE' : 'TEAMWORK GRAPH NOT CONFIGURED'} />
          </div>
        </div>
        <p style={{ margin: '0 0 6px', fontSize: 13, color: 'var(--thelivu-text)' }}>
          {r.executiveOverview}
        </p>
        {r.assessmentRationale ? (
          <p className="tl-risk-sub" style={{ margin: 0 }}>
            <strong>Rationale (AI Framing):</strong> {r.assessmentRationale}
          </p>
        ) : null}
      </div>

      {/* Deterministic Delivery Progress */}
      <div className="tl-release-card" style={{ padding: 12 }}>
        <div className="tl-release-card__head">
          <strong style={{ fontSize: 12 }}>Delivery Progress (Deterministic Jira REST)</strong>
          <StatusBadge label="JIRA_REST" tone="JIRA_REST" />
        </div>
        <div className="tl-progress-track" aria-label={`Release completion ${prog.completionPercent || 0}%`}>
          <div
            className="tl-progress-fill"
            style={{ width: `${Math.min(100, Math.max(0, prog.completionPercent || 0))}%` }}
          />
        </div>
        <div className="tl-drawer__workload-row">
          <span>
            Completion: <strong>{prog.completionPercent ?? 0}%</strong> ({prog.resolvedCount ?? 0}/
            {prog.totalIssues ?? 0} resolved)
          </span>
          <span>
            Unresolved: <strong>{prog.unresolvedCount ?? 0}</strong>
          </span>
          <span>
            Unassigned unresolved: <strong>{prog.unassignedUnresolvedCount ?? 0}</strong>
          </span>
        </div>
      </div>

      {/* Critical & High Unresolved Work */}
      <div className="tl-release-card" style={{ padding: 12 }}>
        <div className="tl-release-card__head">
          <strong style={{ fontSize: 12 }}>
            Critical &amp; High Unresolved Work ({r.criticalHighUnresolvedWork?.length || 0})
          </strong>
          <StatusBadge label="JIRA_REST" tone="JIRA_REST" />
        </div>
        {!r.criticalHighUnresolvedWork || r.criticalHighUnresolvedWork.length === 0 ? (
          <p className="tl-risk-sub" style={{ margin: 0 }}>
            No unresolved Critical or High priority issues in this scope.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {r.criticalHighUnresolvedWork.slice(0, 6).map((item) => (
              <div key={item.key} className="tl-chat-rec-item">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {renderIssueLinks([item.key])}
                    <strong>{item.summary}</strong>
                  </div>
                  <StatusBadge label={item.priority} />
                </div>
                <span className="tl-risk-sub">
                  {item.status} · Owner: {item.assigneeDisplayName || 'Unassigned'} · Due:{' '}
                  {item.dueDate || 'Not set'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top 3 Prioritized Recommendations */}
      <div className="tl-release-card" style={{ padding: 12 }}>
        <div className="tl-release-card__head">
          <strong style={{ fontSize: 12 }}>
            Top Recommended Actions ({r.topRecommendations?.length || 0})
          </strong>
          <StatusBadge label="Advisory — Not Executed" tone="Neutral" />
        </div>
        {!r.topRecommendations || r.topRecommendations.length === 0 ? (
          <p className="tl-risk-sub" style={{ margin: 0 }}>
            No immediate actions recommended.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {r.topRecommendations.map((rec, idx) => (
              <div key={rec.id || idx} className="tl-chat-rec-item">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <strong>{idx + 1}. {rec.action}</strong>
                  <StatusBadge label={rec.priority} />
                </div>
                {rec.reason ? (
                  <span style={{ color: 'var(--thelivu-text-secondary)' }}>{rec.reason}</span>
                ) : null}
                <span className="tl-risk-sub">
                  <strong>Expected benefit:</strong> {rec.expectedDeliveryBenefit}
                </span>
                {renderIssueLinks(rec.relatedIssueKeys)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Organizational Context Signals */}
      <div className="tl-release-card" style={{ padding: 12 }}>
        <div className="tl-release-card__head">
          <strong style={{ fontSize: 12 }}>Organizational Context Signals</strong>
          <StatusBadge label={org.availabilityStatus || 'NOT_CONFIGURED'} />
        </div>
        {!org.signals || org.signals.length === 0 ? (
          <p className="tl-risk-sub" style={{ margin: 0 }}>
            {org.availabilityReason || 'No organizational delivery signals triggered in scope.'}
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {org.signals.map((sig, idx) => (
              <div key={`${sig.type}-${idx}`} className="tl-chat-rec-item">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <strong>{sig.title}</strong>
                  <StatusBadge label={sig.source} />
                </div>
                <span className="tl-risk-sub">{sig.description}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Data Completeness & References */}
      <div className="tl-demo-banner" role="status">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="tl-demo-banner__title">Data Completeness &amp; Evidence References</span>
          {comp.limitations && comp.limitations.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
              {comp.limitations.map((lim) => (
                <li key={lim}>{lim}</li>
              ))}
            </ul>
          ) : (
            <span style={{ fontSize: 12 }}>All queried Jira and Teamwork Graph sources completed cleanly.</span>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
            <span className="tl-risk-sub">Sources: {(comp.sources || ['JIRA_REST']).join(', ')}</span>
            {renderIssueLinks((r.evidenceReferences?.issueKeys || []).slice(0, 8))}
          </div>
        </div>
      </div>
    </div>
  );
}
