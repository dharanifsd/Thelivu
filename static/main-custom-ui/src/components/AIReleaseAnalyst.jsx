import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@forge/bridge';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ErrorState, LoadingState } from './FeedbackStates';
import { MarkdownText } from './MarkdownText';
import { ManagementReportPanel } from './ManagementReportPanel';
import { handleJiraLinkClick, resolveJiraBrowseUrl } from '../utils/jiraNavigation';

const SUGGESTED_QUESTIONS = [
  'Is this release ready?',
  'What is causing delivery risk?',
  'Are there cross-project workload concerns?',
  'What happens if an unresolved issue remains incomplete?',
  'Summarize this release for management.',
];

const ERROR_TITLE_MAP = {
  INSUFFICIENT_EVIDENCE: 'Insufficient release evidence',
  CONTEXT_MISMATCH: 'Project or release context changed',
  MODEL_UNAVAILABLE: 'Forge LLM model unavailable',
  INVALID_MODEL_RESPONSE: 'Invalid AI model response',
  OUTPUT_LIMIT_REACHED: 'Output token limit reached',
  TOKEN_LIMIT_REACHED: 'Forge LLM token limit reached',
  RATE_LIMITED: 'Forge LLM rate limit reached',
  TIMEOUT: 'Forge LLM request timed out',
};

const MAX_HISTORY_TO_SEND = 6;
const MAX_HISTORY_TURN_CHARS = 240;

function formatTelemetry(model, usage, finishReason, requestType) {
  const parts = [];
  if (requestType) {
    parts.push(requestType);
  }
  if (model?.model) {
    parts.push(model.model);
  }
  if (usage && typeof usage.totalTokens === 'number') {
    const inOut =
      typeof usage.inputTokens === 'number' && typeof usage.outputTokens === 'number'
        ? ` (${usage.inputTokens} in / ${usage.outputTokens} out)`
        : '';
    parts.push(`${usage.totalTokens} tok${inOut}`);
  }
  if (finishReason) {
    parts.push(`finish: ${finishReason}`);
  }
  return parts.join(' · ');
}

function buildConversationHistoryPayload(messages, projectKey, releaseId) {
  return messages.slice(-MAX_HISTORY_TO_SEND).map((msg) => {
    const raw = String(msg.role === 'user' ? msg.text : msg.answer || '').trim();
    const content =
      raw.length > MAX_HISTORY_TURN_CHARS
        ? `${raw.slice(0, MAX_HISTORY_TURN_CHARS - 3)}...`
        : raw;
    return {
      role: msg.role,
      content,
      projectKey,
      releaseId: String(releaseId ?? 'all'),
    };
  });
}

/**
 * THELIVU AI Release Analyst (Phases 4A & 4B — Powered by Atlassian Forge LLMs `@forge/llm`).
 *
 * Left pane: Phase 4A structured release analysis with compact output limits and controlled retry.
 * Right pane: Phase 4B multi-turn conversational analyst strictly grounded in verified
 * project/release Jira & Teamwork Graph evidence with automatic context isolation.
 */
export function AIReleaseAnalyst({
  selectedProjectKey,
  selectedReleaseId,
  selectedReleaseName,
  jiraIssuesLoading,
  jiraIssuesError,
  totalScopedIssues,
  twgStatus,
  onSelectIssueKey,
  siteUrl,
}) {
  // Phase 4A/4C structured analysis & management report state
  const [leftPaneTab, setLeftPaneTab] = useState('analysis'); // 'analysis' | 'report'
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisResult, setAnalysisResult] = useState(null);
  const [analysisError, setAnalysisError] = useState(null);
  const [analysisMeta, setAnalysisMeta] = useState(null);
  const [expandedFindings, setExpandedFindings] = useState({});

  const [reportLoading, setReportLoading] = useState(false);
  const [reportResult, setReportResult] = useState(null);
  const [reportError, setReportError] = useState(null);
  const [reportMeta, setReportMeta] = useState(null);

  // Phase 4B multi-turn conversation state
  const [questionInput, setQuestionInput] = useState('');
  const [conversationMessages, setConversationMessages] = useState([]);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState('');
  const [sessionUsage, setSessionUsage] = useState({
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    lastModel: null,
  });

  const analysisInFlightRef = useRef(false);
  const reportInFlightRef = useRef(false);
  const qaInFlightRef = useRef(false);
  const conversationEpochRef = useRef(0);
  const scopeKeyRef = useRef('');
  const threadEndRef = useRef(null);
  const textareaRef = useRef(null);

  const normalizedReleaseId = String(selectedReleaseId ?? 'all');
  const currentScopeKey = `${selectedProjectKey || ''}::${normalizedReleaseId}`;
  scopeKeyRef.current = currentScopeKey;

  // Enforce strict project & release isolation: reset analysis, report, and conversation when scope changes
  useEffect(() => {
    conversationEpochRef.current += 1;
    qaInFlightRef.current = false;
    analysisInFlightRef.current = false;
    reportInFlightRef.current = false;

    setAnalysisLoading(false);
    setAnalysisResult(null);
    setAnalysisError(null);
    setAnalysisMeta(null);
    setExpandedFindings({});

    setReportLoading(false);
    setReportResult(null);
    setReportError(null);
    setReportMeta(null);

    setQuestionInput('');
    setConversationMessages([]);
    setQaLoading(false);
    setQaError(null);
    setLastFailedQuestion('');
    setSessionUsage({ inputTokens: 0, outputTokens: 0, totalTokens: 0, lastModel: null });
  }, [selectedProjectKey, selectedReleaseId]);

  useEffect(() => {
    if (threadEndRef.current && typeof threadEndRef.current.scrollIntoView === 'function') {
      threadEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [conversationMessages.length, qaLoading, qaError]);

  const waitingForEvidence = Boolean(jiraIssuesLoading || !selectedProjectKey);
  const hasJiraFailure = Boolean(jiraIssuesError);
  const insufficientEvidence = !waitingForEvidence && !hasJiraFailure && totalScopedIssues === 0;
  const isDataIncomplete = twgStatus === 'PARTIAL' || twgStatus === 'UNAVAILABLE';

  const handleGenerateAnalysis = async (compactMode = false) => {
    if (
      analysisInFlightRef.current ||
      analysisLoading ||
      waitingForEvidence ||
      hasJiraFailure ||
      insufficientEvidence
    ) {
      return;
    }

    setLeftPaneTab('analysis');
    const requestScope = currentScopeKey;
    analysisInFlightRef.current = true;
    setAnalysisLoading(true);
    setAnalysisError(null);

    try {
      const response = await invoke('generateReleaseAiAnalysis', {
        projectKey: selectedProjectKey,
        releaseId: normalizedReleaseId,
        compactMode: Boolean(compactMode),
      });

      if (scopeKeyRef.current !== requestScope) {
        return;
      }

      setAnalysisMeta({
        requestType: response?.requestType || 'RELEASE_ANALYSIS',
        model: response?.model || null,
        usage: response?.usage || null,
        finishReason: response?.finishReason || null,
      });

      if (!response || response.ok === false) {
        setAnalysisResult(null);
        setAnalysisError(
          response?.error || {
            code: 'MODEL_UNAVAILABLE',
            message: 'Unable to generate AI Release Analysis.',
          }
        );
        return;
      }

      setAnalysisResult(response);
      setExpandedFindings({});
    } catch (err) {
      if (scopeKeyRef.current !== requestScope) {
        return;
      }
      setAnalysisResult(null);
      setAnalysisError({
        code: 'MODEL_UNAVAILABLE',
        message:
          err && err.message ? err.message : 'Failed to invoke generateReleaseAiAnalysis.',
      });
    } finally {
      if (scopeKeyRef.current === requestScope) {
        analysisInFlightRef.current = false;
        setAnalysisLoading(false);
      }
    }
  };

  const handleGenerateReport = async (compactMode = false) => {
    if (
      reportInFlightRef.current ||
      reportLoading ||
      waitingForEvidence ||
      hasJiraFailure ||
      insufficientEvidence
    ) {
      return;
    }

    setLeftPaneTab('report');
    const requestScope = currentScopeKey;
    reportInFlightRef.current = true;
    setReportLoading(true);
    setReportError(null);

    try {
      const response = await invoke('generateManagementReleaseReport', {
        projectKey: selectedProjectKey,
        releaseId: normalizedReleaseId,
        compactMode: Boolean(compactMode),
      });

      if (scopeKeyRef.current !== requestScope) {
        return;
      }

      setReportMeta({
        requestType: response?.requestType || 'MANAGEMENT_REPORT',
        model: response?.model || null,
        usage: response?.usage || null,
        finishReason: response?.finishReason || null,
      });

      if (!response || response.ok === false) {
        setReportResult(null);
        setReportError(
          response?.error || {
            code: 'MODEL_UNAVAILABLE',
            message: 'Unable to generate Management Release Report.',
          }
        );
        return;
      }

      setReportResult(response);
    } catch (err) {
      if (scopeKeyRef.current !== requestScope) {
        return;
      }
      setReportResult(null);
      setReportError({
        code: 'MODEL_UNAVAILABLE',
        message:
          err && err.message ? err.message : 'Failed to invoke generateManagementReleaseReport.',
      });
    } finally {
      if (scopeKeyRef.current === requestScope) {
        reportInFlightRef.current = false;
        setReportLoading(false);
      }
    }
  };

  const resetConversation = ({ focusComposer = false } = {}) => {
    conversationEpochRef.current += 1;
    qaInFlightRef.current = false;
    setConversationMessages([]);
    setQaLoading(false);
    setQaError(null);
    setLastFailedQuestion('');
    setSessionUsage({ inputTokens: 0, outputTokens: 0, totalTokens: 0, lastModel: null });
    if (focusComposer) {
      setQuestionInput('');
      setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
        }
      }, 0);
    }
  };

  const handleAskQuestion = async (rawQuestion, { compactMode = false, isRetry = false } = {}) => {
    const trimmed = String(rawQuestion ?? questionInput ?? '').trim();
    if (
      !trimmed ||
      qaInFlightRef.current ||
      qaLoading ||
      waitingForEvidence ||
      hasJiraFailure ||
      insufficientEvidence
    ) {
      return;
    }

    const requestScope = currentScopeKey;
    const requestEpoch = conversationEpochRef.current;

    qaInFlightRef.current = true;
    setQaLoading(true);
    setQaError(null);
    setLastFailedQuestion('');

    // Build history from existing completed turns before adding the new turn
    const historyPayload = buildConversationHistoryPayload(
      conversationMessages,
      selectedProjectKey,
      normalizedReleaseId
    );

    if (!isRetry) {
      setQuestionInput('');
      setConversationMessages((prev) => [
        ...prev,
        {
          id: `u-${Date.now()}-${prev.length}`,
          role: 'user',
          text: trimmed,
          projectKey: selectedProjectKey,
          releaseId: normalizedReleaseId,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    }

    try {
      const response = await invoke('askReleaseAiQuestion', {
        projectKey: selectedProjectKey,
        releaseId: normalizedReleaseId,
        question: trimmed,
        conversationHistory: historyPayload,
        compactMode: Boolean(compactMode),
      });

      // Discard stale response if user switched project/release or started a new conversation
      if (
        scopeKeyRef.current !== requestScope ||
        conversationEpochRef.current !== requestEpoch
      ) {
        return;
      }

      if (response?.usage) {
        setSessionUsage((prev) => ({
          inputTokens: prev.inputTokens + Number(response.usage.inputTokens || 0),
          outputTokens: prev.outputTokens + Number(response.usage.outputTokens || 0),
          totalTokens: prev.totalTokens + Number(response.usage.totalTokens || 0),
          lastModel: response?.model || prev.lastModel,
        }));
      } else if (response?.model) {
        setSessionUsage((prev) => ({ ...prev, lastModel: response.model }));
      }

      if (!response || response.ok === false) {
        const telemetryText = formatTelemetry(
          response?.model,
          response?.usage,
          response?.finishReason,
          response?.requestType
        );
        setLastFailedQuestion(trimmed);
        setQaError({
          ...(response?.error || {
            code: 'MODEL_UNAVAILABLE',
            message: 'Unable to answer the release question.',
          }),
          telemetryText,
        });
        return;
      }

      const qa = response.response || {};
      setConversationMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}-${prev.length}`,
          role: 'assistant',
          answer: qa.answer || '',
          keyPoints: Array.isArray(qa.keyPoints) ? qa.keyPoints : [],
          recommendations: Array.isArray(qa.recommendations) ? qa.recommendations : [],
          limitations: Array.isArray(qa.limitations) ? qa.limitations : [],
          isHypothetical: Boolean(qa.isHypothetical),
          referencedIssueKeys: Array.isArray(qa.issueKeys)
            ? qa.issueKeys
            : Array.isArray(qa.referencedIssueKeys)
            ? qa.referencedIssueKeys
            : [],
          sources: Array.isArray(qa.evidenceSources)
            ? qa.evidenceSources
            : Array.isArray(qa.sources)
            ? qa.sources
            : ['JIRA_REST'],
          model: response.model || null,
          usage: response.usage || null,
          finishReason: response.finishReason || null,
          requestType: response.requestType || 'CONVERSATIONAL_QA',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch (err) {
      if (
        scopeKeyRef.current !== requestScope ||
        conversationEpochRef.current !== requestEpoch
      ) {
        return;
      }
      setLastFailedQuestion(trimmed);
      setQaError({
        code: 'MODEL_UNAVAILABLE',
        message: err && err.message ? err.message : 'Failed to invoke askReleaseAiQuestion.',
      });
    } finally {
      if (
        scopeKeyRef.current === requestScope &&
        conversationEpochRef.current === requestEpoch
      ) {
        qaInFlightRef.current = false;
        setQaLoading(false);
      }
    }
  };

  const handleComposerKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (questionInput.trim() && !qaLoading) {
        handleAskQuestion(questionInput);
      }
    }
  };

  const scopeLabel = selectedReleaseName
    ? `${selectedProjectKey} · ${selectedReleaseName}`
    : selectedProjectKey || 'No project selected';

  const analysisTelemetry = formatTelemetry(
    analysisMeta?.model,
    analysisMeta?.usage,
    analysisMeta?.finishReason,
    analysisMeta?.requestType
  );

  const reportTelemetry = formatTelemetry(
    reportMeta?.model,
    reportMeta?.usage,
    reportMeta?.finishReason,
    reportMeta?.requestType
  );

  const toggleFindingEvidence = (key) => {
    setExpandedFindings((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const renderIssueLinks = (keys) => {
    if (!Array.isArray(keys) || keys.length === 0) {
      return null;
    }
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        {keys.map((key) => {
          if (typeof onSelectIssueKey === 'function') {
            return (
              <button
                key={key}
                type="button"
                className="tl-issue-key tl-issue-key-btn"
                title={`Inspect ${key}`}
                onClick={() => onSelectIssueKey(key)}
              >
                {key}
              </button>
            );
          }
          const href = resolveJiraBrowseUrl(null, key, siteUrl);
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
    );
  };

  const isAnalysisOutputLimitError =
    analysisError?.code === 'OUTPUT_LIMIT_REACHED' ||
    analysisError?.code === 'TOKEN_LIMIT_REACHED';

  const isQaOutputLimitError =
    qaError?.code === 'OUTPUT_LIMIT_REACHED' || qaError?.code === 'TOKEN_LIMIT_REACHED';

  const hasConversationActivity = conversationMessages.length > 0 || Boolean(qaError);

  return (
    <section className="tl-card" aria-labelledby="tl-ai-analyst-heading">
      <div className="tl-card__header">
        <div className="tl-card__title-group">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 id="tl-ai-analyst-heading" className="tl-card__title">
              AI Release Analyst
            </h3>
            <StatusBadge label="Forge LLMs (On-Platform)" tone="Accent" />
            {analysisResult?.analysis?.overallAssessment ? (
              <StatusBadge label={analysisResult.analysis.overallAssessment} />
            ) : null}
            {isDataIncomplete ? (
              <StatusBadge label="Evidence Incomplete" tone="At Risk" />
            ) : null}
          </div>
          <p className="tl-card__subtitle">
            Explains verified Jira and Teamwork Graph evidence for <strong>{scopeLabel}</strong> without external AI services.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="tl-btn tl-btn--sm"
            disabled={reportLoading || waitingForEvidence || hasJiraFailure || insufficientEvidence}
            onClick={() => handleGenerateReport(false)}
          >
            {reportLoading ? 'Building Report...' : 'Generate Management Report'}
          </button>
          <button
            type="button"
            className="tl-btn tl-btn--primary tl-btn--sm"
            disabled={analysisLoading || waitingForEvidence || hasJiraFailure || insufficientEvidence}
            onClick={() => handleGenerateAnalysis(false)}
          >
            {analysisLoading ? 'Generating...' : 'Generate AI Analysis'}
          </button>
        </div>
      </div>

      <div className="tl-card__body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {waitingForEvidence ? (
          <LoadingState
            message="Waiting for release evidence..."
            detail="AI Release Analyst becomes available once Jira issues finish loading."
          />
        ) : hasJiraFailure ? (
          <ErrorState
            code={jiraIssuesError.code}
            title="Cannot run AI analysis without Jira evidence"
            message={jiraIssuesError.message}
          />
        ) : insufficientEvidence ? (
          <EmptyState
            title="Insufficient evidence for AI analysis"
            message="The selected project or release currently has zero Jira issues. Select a scope with issues before running AI Release Analyst."
          />
        ) : (
          <>
            <div className="tl-evidence-disclaimer" role="note">
              <div className="tl-inline-row">
                <StatusBadge label="JIRA_REST" tone="JIRA_REST" />
                <StatusBadge label="TEAMWORK_GRAPH" tone="TEAMWORK_GRAPH" />
                <span>
                  Direct Jira metrics &amp; risk rules stay deterministic and unchanged.
                </span>
              </div>
              <div className="tl-inline-row">
                <StatusBadge label="AI Interpretation" tone="Neutral" />
                <span>
                  Summaries and Q&amp;A are generated on-platform strictly from that verified evidence.
                </span>
              </div>
            </div>

            <div className="tl-ai-grid">
            {/* Left Column: Structured Release Analysis OR Management Release Report */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div className="tl-filter-group" role="tablist" aria-label="AI output views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftPaneTab === 'analysis'}
                    className={`tl-filter-pill ${leftPaneTab === 'analysis' ? 'tl-filter-pill--active' : ''}`}
                    onClick={() => setLeftPaneTab('analysis')}
                  >
                    Structured Analysis
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftPaneTab === 'report'}
                    className={`tl-filter-pill ${leftPaneTab === 'report' ? 'tl-filter-pill--active' : ''}`}
                    onClick={() => setLeftPaneTab('report')}
                  >
                    Management Report
                  </button>
                </div>
                {leftPaneTab === 'analysis' && analysisTelemetry ? (
                  <span className="tl-risk-sub tl-mono">{analysisTelemetry}</span>
                ) : null}
              </div>

              {leftPaneTab === 'report' ? (
                <ManagementReportPanel
                  loading={reportLoading}
                  error={reportError}
                  reportResult={reportResult}
                  telemetryText={reportTelemetry}
                  onGenerate={handleGenerateReport}
                  renderIssueLinks={renderIssueLinks}
                />
              ) : analysisLoading ? (
                <LoadingState
                  message="Generating concise release analysis..."
                  detail="Invoking Forge LLMs on verified Jira and Teamwork Graph evidence."
                />
              ) : analysisError ? (
                isAnalysisOutputLimitError ? (
                  <div className="tl-state-box tl-state-box--error" role="alert">
                    <div style={{ marginBottom: 6 }}>
                      <StatusBadge label="Output Limit Reached" tone="Blocked" />
                    </div>
                    <h4 className="tl-state-box__title">
                      Output token limit reached before JSON completed
                    </h4>
                    <p className="tl-state-box__message">
                      {analysisError.message} Retry with shorter summary mode to keep findings and actions within budget.
                    </p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                      <button
                        type="button"
                        className="tl-btn tl-btn--primary tl-btn--sm"
                        onClick={() => handleGenerateAnalysis(true)}
                      >
                        Retry (Shorter Response)
                      </button>
                      <button
                        type="button"
                        className="tl-btn tl-btn--sm"
                        onClick={() => handleGenerateAnalysis(false)}
                      >
                        Retry Standard
                      </button>
                    </div>
                  </div>
                ) : (
                  <ErrorState
                    code={analysisError.code}
                    title={ERROR_TITLE_MAP[analysisError.code] || 'AI Analysis failed'}
                    message={analysisError.message}
                    onRetry={() => handleGenerateAnalysis(false)}
                  />
                )
              ) : !analysisResult ? (
                <EmptyState
                  title="Ready to analyze release evidence"
                  message={`Click "Generate AI Analysis" to synthesize ${totalScopedIssues} Jira issue(s) and available Teamwork Graph context into concise findings and priority actions.`}
                  actionLabel="Generate AI Analysis"
                  onAction={() => handleGenerateAnalysis(false)}
                />
              ) : (
                <>
                  {/* Release Summary */}
                  <div className="tl-ai-summary-box">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                      <strong style={{ fontSize: 13 }}>Release Summary</strong>
                      <StatusBadge label={analysisResult.analysis.overallAssessment} />
                    </div>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--thelivu-text)' }}>
                      {analysisResult.analysis.releaseSummary}
                    </p>
                  </div>

                  {/* Key Findings */}
                  <div>
                    <h5 style={{ margin: '0 0 8px', fontSize: 12, fontWeight: 600, textTransform: 'uppercase', color: 'var(--thelivu-text-muted)' }}>
                      Key Findings ({analysisResult.analysis.keyFindings.length})
                    </h5>
                    {analysisResult.analysis.keyFindings.length === 0 ? (
                      <p className="tl-risk-sub" style={{ margin: 0 }}>
                        No key risk findings highlighted in the supplied evidence.
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {analysisResult.analysis.keyFindings.map((finding, idx) => {
                          const findingKey = `${finding.title}-${idx}`;
                          const isExpanded = Boolean(expandedFindings[findingKey]);
                          const ev = finding.supportingEvidence || {};
                          const evCount =
                            (ev.risks?.length || 0) +
                            (ev.insights?.length || 0) +
                            (ev.issueSnapshots?.length || 0);

                          return (
                            <article key={findingKey} className="tl-release-card" style={{ padding: 12 }}>
                              <div className="tl-release-card__head">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                  <strong style={{ fontSize: 13 }}>{finding.title}</strong>
                                  {finding.severity ? <StatusBadge label={finding.severity} /> : null}
                                  <StatusBadge label="AI Interpretation" tone="Neutral" />
                                </div>
                                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                  {finding.sources.map((src) => (
                                    <StatusBadge key={src} label={src} />
                                  ))}
                                  {finding.availabilityStatus ? (
                                    <StatusBadge
                                      label={`TWG: ${finding.availabilityStatus}`}
                                      tone={
                                        finding.availabilityStatus === 'AVAILABLE'
                                          ? 'Ready'
                                          : finding.availabilityStatus === 'PARTIAL'
                                          ? 'At Risk'
                                          : 'Neutral'
                                      }
                                    />
                                  ) : null}
                                </div>
                              </div>

                              <p style={{ margin: 0, fontSize: 12, color: 'var(--thelivu-text-secondary)' }}>
                                {finding.explanation}
                              </p>

                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                                {renderIssueLinks(finding.affectedIssueKeys)}
                                {evCount > 0 ? (
                                  <button
                                    type="button"
                                    className="tl-evidence-toggle"
                                    aria-expanded={isExpanded}
                                    onClick={() => toggleFindingEvidence(findingKey)}
                                  >
                                    {isExpanded ? 'Hide Direct Evidence' : `Show Direct Evidence (${evCount})`}
                                  </button>
                                ) : null}
                              </div>

                              {isExpanded ? (
                                <div className="tl-evidence-box">
                                  <span className="tl-chat-sublist__title">
                                    Direct Supporting Evidence (Deterministic)
                                  </span>
                                  {(ev.risks || []).map((r, rIdx) => (
                                    <div key={`ev-r-${rIdx}`}>
                                      <strong>[JIRA_REST]</strong> Rule <code>{r.type}</code> ({r.severity}) →{' '}
                                      {(r.issueKeys || []).join(', ')}
                                    </div>
                                  ))}
                                  {(ev.insights || []).map((ins, iIdx) => (
                                    <div key={`ev-i-${iIdx}`}>
                                      <strong>[TEAMWORK_GRAPH]</strong> Signal <code>{ins.type}</code> →{' '}
                                      {(ins.issueKeys || []).join(', ')}
                                    </div>
                                  ))}
                                  {(ev.issueSnapshots || []).map((snap) => (
                                    <div key={`ev-s-${snap.key}`}>
                                      <strong>{snap.key}:</strong> {snap.status} · Priority: {snap.priority || 'None'} · Owner: {snap.owner || 'Unassigned'} · Due: {snap.dueDate || 'Not set'}
                                    </div>
                                  ))}
                                </div>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Priority Actions */}
                  <div>
                    <h5 style={{ margin: '0 0 8px', fontSize: 12, fontWeight: 600, textTransform: 'uppercase', color: 'var(--thelivu-text-muted)' }}>
                      Prioritized Recommendations ({analysisResult.analysis.priorityActions.length})
                    </h5>
                    {analysisResult.analysis.priorityActions.length === 0 ? (
                      <p className="tl-risk-sub" style={{ margin: 0 }}>
                        No priority actions returned.
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {analysisResult.analysis.priorityActions.map((act, idx) => (
                          <article key={act.id || `${act.action}-${idx}`} className="tl-release-card" style={{ padding: 12 }}>
                            <div className="tl-release-card__head">
                              <strong style={{ fontSize: 13 }}>{act.action}</strong>
                              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                <StatusBadge label={act.priority} />
                                <StatusBadge label="Advisory (Not Executed)" tone="Neutral" />
                              </div>
                            </div>
                            {act.reason ? (
                              <p style={{ margin: 0, fontSize: 12, color: 'var(--thelivu-text-secondary)' }}>
                                {act.reason}
                              </p>
                            ) : null}
                            {act.expectedDeliveryBenefit ? (
                              <p className="tl-risk-sub" style={{ margin: 0 }}>
                                <strong>Expected delivery benefit:</strong> {act.expectedDeliveryBenefit}
                              </p>
                            ) : null}
                            {renderIssueLinks(act.relatedIssueKeys || act.affectedIssueKeys)}
                          </article>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Data Limitations */}
                  {analysisResult.analysis.dataLimitations.length > 0 ? (
                    <div className="tl-demo-banner" role="status">
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="tl-demo-banner__title">Data Limitations</span>
                        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
                          {analysisResult.analysis.dataLimitations.map((lim) => (
                            <li key={lim}>{lim}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {/* Right Column: Conversational Release Analyst */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="tl-chat-header-bar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h4 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
                    Ask THELIVU Analyst
                  </h4>
                  <StatusBadge label={scopeLabel} tone="Neutral" />
                </div>

                <div className="tl-chat-controls">
                  <button
                    type="button"
                    className="tl-btn tl-btn--sm"
                    disabled={qaLoading}
                    onClick={() => resetConversation({ focusComposer: true })}
                    title="Start a new isolated conversation for the selected release"
                  >
                    New conversation
                  </button>
                  <button
                    type="button"
                    className="tl-btn tl-btn--sm"
                    disabled={qaLoading || !hasConversationActivity}
                    onClick={() => resetConversation({ focusComposer: false })}
                    title="Clear current messages"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {sessionUsage.totalTokens > 0 ? (
                <div className="tl-risk-sub tl-mono">
                  Session usage{sessionUsage.lastModel?.model ? ` (${sessionUsage.lastModel.model})` : ''}:{' '}
                  {sessionUsage.totalTokens} tokens ({sessionUsage.inputTokens} in /{' '}
                  {sessionUsage.outputTokens} out)
                </div>
              ) : null}

              {/* Suggested Release Questions */}
              <div className="tl-ai-chips" role="group" aria-label={`Suggested questions for ${scopeLabel}`}>
                {SUGGESTED_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    className="tl-ai-chip"
                    disabled={qaLoading}
                    onClick={() => handleAskQuestion(q)}
                  >
                    {q}
                  </button>
                ))}
              </div>

              {/* Conversation Thread */}
              <div className="tl-chat-thread" aria-live="polite">
                {conversationMessages.length === 0 && !qaLoading && !qaError ? (
                  <div className="tl-issue-empty" style={{ border: 'none', background: 'transparent' }}>
                    Ask a question or pick a prompt above to start a grounded conversation for{' '}
                    <strong>{scopeLabel}</strong>. Follow-ups retain recent turns automatically and reset if you switch project or release.
                  </div>
                ) : null}

                {conversationMessages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="tl-chat-msg tl-chat-msg--user">
                      <div className="tl-chat-msg__head">
                        <strong style={{ fontSize: 12 }}>You</strong>
                        <span className="tl-chat-msg__meta">{msg.timestamp}</span>
                      </div>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{msg.text}</div>
                    </div>
                  ) : (
                    <article key={msg.id} className="tl-chat-msg tl-chat-msg--assistant">
                      <div className="tl-chat-msg__head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 12 }}>THELIVU Analyst</strong>
                          {msg.isHypothetical ? (
                            <StatusBadge label="Hypothetical Scenario" tone="Hypothetical Scenario" />
                          ) : null}
                          {msg.sources.map((src) => (
                            <StatusBadge key={src} label={src} />
                          ))}
                        </div>
                        <span className="tl-chat-msg__meta tl-mono">
                          {formatTelemetry(msg.model, msg.usage, msg.finishReason, msg.requestType) ||
                            msg.timestamp}
                        </span>
                      </div>

                      <MarkdownText
                        content={msg.answer}
                        validIssueKeys={msg.referencedIssueKeys}
                        siteUrl={siteUrl}
                      />

                      {msg.keyPoints.length > 0 ? (
                        <div className="tl-chat-sublist">
                          <span className="tl-chat-sublist__title">Key Observations</span>
                          {msg.keyPoints.map((pt, idx) => (
                            <div key={`${msg.id}-kp-${idx}`} className="tl-chat-rec-item">
                              <div>{pt.text}</div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                {renderIssueLinks(pt.issueKeys)}
                                {Array.isArray(pt.sources) &&
                                  pt.sources.map((src) => <StatusBadge key={src} label={src} />)}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {msg.recommendations.length > 0 ? (
                        <div className="tl-chat-sublist">
                          <span className="tl-chat-sublist__title">Recommended Next Steps</span>
                          {msg.recommendations.map((rec, idx) => (
                            <div key={`${msg.id}-rec-${idx}`} className="tl-chat-rec-item">
                              <strong>{rec.action}</strong>
                              {rec.reason ? (
                                <span style={{ color: 'var(--thelivu-text-secondary)' }}>
                                  {rec.reason}
                                </span>
                              ) : null}
                              {renderIssueLinks(rec.issueKeys)}
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {msg.referencedIssueKeys.length > 0 ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className="tl-chat-sublist__title">Referenced Issues:</span>
                          {renderIssueLinks(msg.referencedIssueKeys)}
                        </div>
                      ) : null}

                      {msg.limitations.length > 0 ? (
                        <div
                          style={{
                            fontSize: 11,
                            color: '#92400e',
                            backgroundColor: '#fffbeb',
                            padding: '6px 8px',
                            borderRadius: 6,
                            border: '1px solid #fde68a',
                          }}
                        >
                          <strong>Evidence notes:</strong> {msg.limitations.join(' ')}
                        </div>
                      ) : null}
                    </article>
                  )
                )}

                {qaLoading ? (
                  <LoadingState
                    message="Analyzing question against release evidence..."
                    detail={`Querying Forge LLMs strictly within ${scopeLabel}.`}
                  />
                ) : null}

                {qaError && !qaLoading ? (
                  isQaOutputLimitError ? (
                    <div className="tl-state-box tl-state-box--error" role="alert">
                      <StatusBadge label="Output Limit Reached" tone="Blocked" />
                      <h4 className="tl-state-box__title">Answer reached output token limit</h4>
                      <p className="tl-state-box__message">{qaError.message}</p>
                      {qaError.telemetryText ? (
                        <p className="tl-risk-sub tl-mono" style={{ margin: '0 0 8px' }}>
                          {qaError.telemetryText}
                        </p>
                      ) : null}
                      {lastFailedQuestion ? (
                        <button
                          type="button"
                          className="tl-btn tl-btn--primary tl-btn--sm"
                          onClick={() =>
                            handleAskQuestion(lastFailedQuestion, {
                              compactMode: true,
                              isRetry: true,
                            })
                          }
                        >
                          Retry (Shorter Answer)
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <ErrorState
                      code={qaError.code}
                      title={ERROR_TITLE_MAP[qaError.code] || 'Unable to answer question'}
                      message={qaError.message}
                      onRetry={
                        lastFailedQuestion
                          ? () => handleAskQuestion(lastFailedQuestion, { isRetry: true })
                          : undefined
                      }
                    />
                  )
                ) : null}

                <div ref={threadEndRef} />
              </div>

              {/* Composer: Enter submits, Shift+Enter inserts newline */}
              <form
                className="tl-chat-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  handleAskQuestion(questionInput);
                }}
              >
                <textarea
                  ref={textareaRef}
                  className="tl-chat-textarea"
                  maxLength={500}
                  aria-label={`Ask THELIVU Analyst about ${scopeLabel}`}
                  placeholder={`Ask a question or follow-up about ${scopeLabel}... (Enter to send, Shift+Enter for newline)`}
                  value={questionInput}
                  disabled={qaLoading}
                  onChange={(event) => setQuestionInput(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                />
                <div className="tl-chat-composer__footer">
                  <span className="tl-risk-sub">
                    Grounded in verified Jira & Teamwork Graph evidence · {questionInput.length}/500
                  </span>
                  <button
                    type="submit"
                    className="tl-btn tl-btn--primary tl-btn--sm"
                    disabled={qaLoading || !questionInput.trim()}
                  >
                    {qaLoading ? 'Sending...' : 'Send'}
                  </button>
                </div>
              </form>
            </div>
          </div>
          </>
        )}
      </div>
    </section>
  );
}
