/**
 * THELIVU Management Release Report Service (Phase 4C)
 *
 * Combines 100% deterministic Jira REST + Teamwork Graph metrics with a compact,
 * on-demand Forge LLM (`@forge/llm`) executive framing pass.
 *
 * Design & Cost Controls:
 * - Never invents metrics, counts, issues, teams, or release dates: progress counters,
 *   Critical/High unresolved items, risk lists, TWG signals, and data limitations come
 *   directly from verified backend services.
 * - Uses a bounded `max_completion_tokens: 650` budget with automatic 1x shorter retry
 *   on `max_tokens` and single JSON repair on malformed JSON.
 * - Records `requestType: 'MANAGEMENT_REPORT'` and token usage separately.
 */

import { LLM_POLICY, selectActiveAnalysisModel } from './llmModelConfig.js';
import {
  extractValidIssueKeys,
  isEvidenceSufficient,
  stripSensitiveFields,
} from './releaseEvidenceBuilder.js';
import { buildPrioritizedRecommendations } from './recommendationService.js';
import {
  THELIVU_SYSTEM_PROMPT,
  extractAssistantText,
  parseModelJson,
  redactUnsupportedIssueKeysInProse,
  runLlmWithTimeout,
} from './aiReleaseAnalystService.js';
import { isIssueUnresolved } from './riskEngine.js';

async function defaultForgeChat(prompt) {
  const mod = await import('@forge/llm');
  return mod.chat(prompt);
}

const CRITICAL_HIGH_SET = new Set(['highest', 'critical', 'blocker', 'high']);
const VALID_ASSESSMENTS = new Set(['ON_TRACK', 'ATTENTION_REQUIRED', 'INSUFFICIENT_DATA']);
const SEVERITY_ORDER = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

function truncateWords(text, maxWords) {
  if (typeof text !== 'string') return '';
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return `${words.slice(0, maxWords).join(' ')}...`;
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  return {
    inputTokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : null,
    outputTokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : null,
    totalTokens: typeof usage.total_tokens === 'number' ? usage.total_tokens : null,
  };
}

function mergeUsage(firstUsage, secondUsage) {
  if (!firstUsage && !secondUsage) return null;
  const a = firstUsage || {};
  const b = secondUsage || {};
  const sum = (x, y) =>
    typeof x === 'number' || typeof y === 'number' ? Number(x || 0) + Number(y || 0) : null;
  return {
    inputTokens: sum(a.inputTokens, b.inputTokens),
    outputTokens: sum(a.outputTokens, b.outputTokens),
    totalTokens: sum(a.totalTokens, b.totalTokens),
  };
}

function classifyError(err) {
  const message =
    err && typeof err.message === 'string' && err.message.trim()
      ? err.message
      : 'Forge LLM request failed.';
  const lower = message.toLowerCase();
  if (lower.includes('rate limit') || lower.includes('429')) {
    return { code: 'RATE_LIMITED', message };
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return { code: 'TIMEOUT', message };
  }
  return { code: 'MODEL_UNAVAILABLE', message };
}

/**
 * Generates an on-demand, evidence-grounded management release report combining
 * deterministic Jira + Teamwork Graph sections with concise Forge LLM executive framing.
 */
export async function generateManagementReleaseReport({
  evidencePackage,
  jiraRisks = [],
  issues = [],
  contextInsights = [],
  compactMode = false,
  timeoutMs = LLM_POLICY.requestTimeoutMs,
  chatFn = null,
  listFn = null,
} = {}) {
  const startedAt = Date.now();
  const cleanEvidence = stripSensitiveFields(evidencePackage);
  const sufficiency = isEvidenceSufficient(cleanEvidence);
  if (!sufficiency.sufficient) {
    return {
      ok: false,
      requestType: 'MANAGEMENT_REPORT',
      error: {
        code: 'INSUFFICIENT_EVIDENCE',
        message: sufficiency.reason,
      },
    };
  }

  const modelSelection = await selectActiveAnalysisModel({ listFn });
  if (!modelSelection.ok) {
    return { ...modelSelection, requestType: 'MANAGEMENT_REPORT' };
  }

  const selectedModel = modelSelection.selectedModel;
  const invokeChat = chatFn || defaultForgeChat;
  const validKeys = extractValidIssueKeys(cleanEvidence);
  const evidenceJson = JSON.stringify(cleanEvidence);
  const evidenceBytes = Buffer.byteLength(evidenceJson, 'utf8');

  const buildReportPrompt = (shortMode) => `Create concise executive release framing strictly from EVIDENCE. Return compact JSON only:
{"overallAssessment":"ON_TRACK|ATTENTION_REQUIRED|INSUFFICIENT_DATA","executiveOverview":"max ${shortMode ? 45 : 75} words for leadership","assessmentRationale":"max ${shortMode ? 25 : 40} words","topRecommendations":[{"priority":"CRITICAL|HIGH|MEDIUM|LOW","action":"concise step","reason":"max 18w","relatedIssueKeys":["KEY-1"],"expectedBenefit":"max 16w"}]}
Limits: max 3 topRecommendations, do NOT repeat counts/issue tables/limitations, cite only EVIDENCE keys.
EVIDENCE:${evidenceJson}`;

  const callReportModel = async (shortMode) =>
    runLlmWithTimeout(
      () =>
        invokeChat({
          model: selectedModel.model,
          messages: [
            { role: 'system', content: THELIVU_SYSTEM_PROMPT },
            { role: 'user', content: buildReportPrompt(shortMode) },
          ],
          temperature: LLM_POLICY.defaultTemperature,
          max_completion_tokens: LLM_POLICY.reportMaxCompletionTokens,
        }),
      timeoutMs
    );

  let response;
  try {
    response = await callReportModel(Boolean(compactMode));
  } catch (err) {
    return {
      ok: false,
      requestType: 'MANAGEMENT_REPORT',
      error: classifyError(err),
      model: selectedModel,
    };
  }

  let { text, finishReason } = extractAssistantText(response);
  let totalUsage = normalizeUsage(response?.usage);
  let autoRetried = false;

  if ((finishReason === 'max_tokens' || finishReason === 'length') && !compactMode) {
    autoRetried = true;
    try {
      const retryResp = await callReportModel(true);
      const retryExt = extractAssistantText(retryResp);
      text = retryExt.text;
      finishReason = retryExt.finishReason || finishReason;
      totalUsage = mergeUsage(totalUsage, normalizeUsage(retryResp?.usage));
    } catch (retryErr) {
      return {
        ok: false,
        requestType: 'MANAGEMENT_REPORT',
        error: classifyError(retryErr),
        model: selectedModel,
        usage: totalUsage,
        finishReason,
      };
    }
  }

  if (finishReason === 'max_tokens' || finishReason === 'length') {
    return {
      ok: false,
      requestType: 'MANAGEMENT_REPORT',
      error: {
        code: 'OUTPUT_LIMIT_REACHED',
        message: 'Forge LLM reached the output token limit while generating the management report.',
      },
      model: selectedModel,
      usage: totalUsage,
      finishReason,
      autoRetried,
    };
  }

  let parsed = parseModelJson(text);
  let repaired = false;

  if (!parsed || typeof parsed.executiveOverview !== 'string' || !parsed.executiveOverview.trim()) {
    try {
      const repairResp = await runLlmWithTimeout(
        () =>
          invokeChat({
            model: selectedModel.model,
            messages: [
              { role: 'system', content: THELIVU_SYSTEM_PROMPT },
              {
                role: 'user',
                content: `Repair malformed output into valid JSON only matching {"overallAssessment":"ON_TRACK|ATTENTION_REQUIRED|INSUFFICIENT_DATA","executiveOverview":"","assessmentRationale":"","topRecommendations":[]}. Do not invent facts.\nBAD:${String(text || '').slice(0, 1500)}`,
              },
            ],
            temperature: 0,
            max_completion_tokens: LLM_POLICY.repairMaxCompletionTokens,
          }),
        timeoutMs
      );
      totalUsage = mergeUsage(totalUsage, normalizeUsage(repairResp?.usage));
      const repairExt = extractAssistantText(repairResp);
      finishReason = repairExt.finishReason || finishReason;
      if (finishReason === 'max_tokens' || finishReason === 'length') {
        return {
          ok: false,
          requestType: 'MANAGEMENT_REPORT',
          error: {
            code: 'OUTPUT_LIMIT_REACHED',
            message: 'Forge LLM reached the output token limit while repairing report JSON.',
          },
          model: selectedModel,
          usage: totalUsage,
          finishReason,
        };
      }
      parsed = parseModelJson(repairExt.text);
      repaired = Boolean(parsed && typeof parsed.executiveOverview === 'string');
    } catch (repairErr) {
      return {
        ok: false,
        requestType: 'MANAGEMENT_REPORT',
        error: classifyError(repairErr),
        model: selectedModel,
        usage: totalUsage,
        finishReason,
      };
    }
  }

  if (!parsed || typeof parsed.executiveOverview !== 'string' || !parsed.executiveOverview.trim()) {
    return {
      ok: false,
      requestType: 'MANAGEMENT_REPORT',
      error: {
        code: 'INVALID_MODEL_RESPONSE',
        message: 'Forge LLM returned an invalid management report response.',
      },
      model: selectedModel,
      usage: totalUsage,
      finishReason,
    };
  }

  const rawAssess = String(parsed.overallAssessment || 'ATTENTION_REQUIRED').trim().toUpperCase();
  const overallAssessment = VALID_ASSESSMENTS.has(rawAssess) ? rawAssess : 'ATTENTION_REQUIRED';

  // Filter cited issue keys strictly against verified evidence
  const cleanRecInputs = [];
  for (const item of Array.isArray(parsed.topRecommendations) ? parsed.topRecommendations : []) {
    if (!item || typeof item.action !== 'string' || !item.action.trim()) continue;
    const rawKeys = Array.isArray(item.relatedIssueKeys) ? item.relatedIssueKeys : [];
    const verified = rawKeys.filter((k) => validKeys.has(k));
    if (rawKeys.length > 0 && verified.length === 0) continue;
    cleanRecInputs.push({
      ...item,
      action: redactUnsupportedIssueKeysInProse(item.action.trim(), validKeys),
      reason:
        typeof item.reason === 'string'
          ? redactUnsupportedIssueKeysInProse(item.reason.trim(), validKeys)
          : '',
      expectedBenefit:
        typeof (item.expectedDeliveryBenefit || item.expectedBenefit) === 'string'
          ? redactUnsupportedIssueKeysInProse(
              String(item.expectedDeliveryBenefit || item.expectedBenefit),
              validKeys
            )
          : '',
      relatedIssueKeys: verified,
    });
  }

  const topRecommendations = buildPrioritizedRecommendations({
    rawActions: cleanRecInputs,
    evidencePackage: cleanEvidence,
    maxCount: 3,
    fallbackToDeterministic: true,
  });

  // Deterministic report sections built directly from Jira + Teamwork Graph data
  const sourceIssues = Array.isArray(issues) && issues.length > 0 ? issues : cleanEvidence.issues || [];
  const totalIssues = cleanEvidence.counts.totalIssuesLoaded;
  const resolvedCount = cleanEvidence.counts.resolvedIssueCount;
  const unresolvedCount = cleanEvidence.counts.unresolvedIssueCount;
  const completionPercent = totalIssues > 0 ? Math.round((resolvedCount / totalIssues) * 100) : 0;

  const criticalHighUnresolvedWork = sourceIssues
    .filter((issue) => {
      const unresolved =
        issue.resolved === true ? false : isIssueUnresolved(issue);
      const prio = String(issue.priority || '').trim().toLowerCase();
      return unresolved && CRITICAL_HIGH_SET.has(prio);
    })
    .map((issue) => ({
      key: issue.key,
      summary: issue.summary || '',
      priority: issue.priority,
      status: issue.status || 'Unknown',
      dueDate: issue.dueDate || issue.due || null,
      assigneeDisplayName: issue.assignee?.displayName || issue.owner || null,
      issueUrl: issue.issueUrl || null,
    }));

  const normalizedRisksSource =
    Array.isArray(jiraRisks) && jiraRisks.length > 0
      ? jiraRisks
      : (cleanEvidence.jiraRisks || []).flatMap((r) =>
          (r.keys || [r.issueKey]).filter(Boolean).map((k) => ({
            id: `${r.type}:${k}`,
            type: r.type,
            severity: r.sev || r.severity || 'MEDIUM',
            title: r.type.replace(/_/g, ' '),
            description: `Deterministic rule ${r.type} flagged ${k}.`,
            issueKey: k,
            recommendedAction: '',
          }))
        );

  const mainDeliveryRisks = [...normalizedRisksSource]
    .sort(
      (a, b) =>
        (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
    )
    .slice(0, 12)
    .map((r) => ({
      id: r.id,
      type: r.type,
      severity: r.severity,
      title: r.title,
      description: r.description,
      issueKey: r.issueKey,
      recommendedAction: r.recommendedAction || '',
      source: 'JIRA_REST',
    }));

  const twgSignals = (Array.isArray(contextInsights) && contextInsights.length > 0
    ? contextInsights
    : cleanEvidence.contextInsights || []
  ).map((sig) => ({
    type: sig.type,
    title: sig.title || sig.type.replace(/_/g, ' '),
    description: sig.description || '',
    affectedIssueKeys: sig.affectedIssueKeys || sig.keys || [],
    relatedUsers: sig.relatedUsers || sig.users || [],
    relatedTeams: Array.isArray(sig.relatedTeams)
      ? sig.relatedTeams.map((t) => t.displayName || t)
      : sig.teams || [],
    source: sig.source || 'JIRA_REST + TEAMWORK_GRAPH',
  }));

  const telemetry = {
    requestType: 'MANAGEMENT_REPORT',
    model: selectedModel.model,
    inputTokens: totalUsage?.inputTokens ?? null,
    outputTokens: totalUsage?.outputTokens ?? null,
    totalTokens: totalUsage?.totalTokens ?? null,
    finishReason: finishReason || null,
    repaired,
    autoRetried,
    evidenceBytes,
    durationMs: Date.now() - startedAt,
  };

  console.info(
    `[THELIVU AI] type=MANAGEMENT_REPORT model=${telemetry.model} finishReason=${telemetry.finishReason} in=${telemetry.inputTokens ?? 'n/a'} out=${telemetry.outputTokens ?? 'n/a'} total=${telemetry.totalTokens ?? 'n/a'} evidenceBytes=${evidenceBytes} repaired=${repaired}`
  );

  return {
    ok: true,
    requestType: 'MANAGEMENT_REPORT',
    report: {
      projectInfo: cleanEvidence.project,
      releaseInfo: cleanEvidence.release,
      overallAssessment,
      executiveOverview: redactUnsupportedIssueKeysInProse(
        truncateWords(parsed.executiveOverview.trim(), 85),
        validKeys
      ),
      assessmentRationale: redactUnsupportedIssueKeysInProse(
        truncateWords(String(parsed.assessmentRationale || '').trim(), 45),
        validKeys
      ),
      deliveryProgress: {
        totalIssues,
        resolvedCount,
        unresolvedCount,
        unassignedUnresolvedCount: cleanEvidence.counts.unassignedUnresolvedCount,
        completionPercent,
        statusBreakdown: cleanEvidence.breakdowns?.byStatus || {},
        priorityBreakdown: cleanEvidence.breakdowns?.byPriority || {},
      },
      criticalHighUnresolvedWork,
      mainDeliveryRisks,
      organizationalContextSignals: {
        availabilityStatus: cleanEvidence.evidenceMetadata?.teamworkGraphStatus || 'NOT_CONFIGURED',
        availabilityReason: cleanEvidence.teamworkGraph?.reason || null,
        teams: cleanEvidence.teamworkGraph?.teams || [],
        workloadSummary: cleanEvidence.teamworkGraph?.summary || null,
        signals: twgSignals,
      },
      topRecommendations,
      dataCompleteness: {
        jiraPaginationComplete: Boolean(cleanEvidence.evidenceMetadata?.jiraPaginationComplete),
        teamworkGraphStatus: cleanEvidence.evidenceMetadata?.teamworkGraphStatus || 'NOT_CONFIGURED',
        limitations: cleanEvidence.evidenceMetadata?.limitations || [],
        sources: cleanEvidence.evidenceMetadata?.sources || ['JIRA_REST'],
      },
      evidenceReferences: {
        issueKeys: Array.from(validKeys),
        sources: cleanEvidence.evidenceMetadata?.sources || ['JIRA_REST'],
      },
    },
    model: selectedModel,
    usage: totalUsage,
    finishReason: finishReason || null,
    telemetry,
    generatedAt: new Date().toISOString(),
  };
}
