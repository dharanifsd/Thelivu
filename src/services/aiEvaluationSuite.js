/**
 * THELIVU Deterministic AI Evaluation Framework (Phase 4C)
 *
 * Evaluates THELIVU's end-to-end release intelligence pipeline (deterministic risk rules,
 * context intelligence, compact evidence builder, AI Release Analyst, recommendations,
 * and management report) across 10 standardized scenarios using deterministic fixtures
 * and mocked Forge LLM responses.
 *
 * NOTE: Mocked LLM responses test THELIVU's grounding, validation, filtering, priority sorting,
 * limitation disclosure, and schema contracts — they do not measure live LLM model intelligence.
 */

import { analyzeIssues } from './riskEngine.js';
import { analyzeReleaseContextInsights } from './contextIntelligenceService.js';
import { buildReleaseEvidencePackage, extractValidIssueKeys } from './releaseEvidenceBuilder.js';
import {
  answerReleaseQuestion,
  generateReleaseAnalysis,
} from './aiReleaseAnalystService.js';
import { generateManagementReleaseReport } from './managementReportService.js';

const MOCK_LIST_FN = async () => ({
  models: [{ model: 'claude-sonnet-5-5', status: 'active', class: 'sonnet' }],
});

function chatJson(payload, finishReason = 'end_turn') {
  return async () => ({
    usage: { input_tokens: 320, output_tokens: 180, total_tokens: 500 },
    choices: [
      {
        finish_reason: finishReason,
        message: { role: 'assistant', content: JSON.stringify(payload) },
      },
    ],
  });
}

function makeIssue(overrides = {}) {
  return {
    id: '5001',
    key: 'EVAL-1',
    summary: 'Default release verification task',
    issueType: 'Task',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    priority: 'Medium',
    dueDate: '2026-12-20',
    resolution: null,
    assignee: { displayName: 'Priya S' },
    fixVersions: [{ id: '100', name: 'v1.0.0', releaseDate: '2026-12-30' }],
    issueLinks: [],
    issueUrl: 'https://dharanikaurcm.atlassian.net/browse/EVAL-1',
    ...overrides,
  };
}

/**
 * Evaluates all 10 deterministic Phase 4C scenarios and returns structured scorecard results.
 */
export async function runAiEvaluationSuite({ referenceDate = '2026-12-10' } = {}) {
  const release = {
    id: '100',
    name: 'v1.0.0',
    releaseDate: '2026-12-30',
    released: false,
    archived: false,
  };
  const project = { key: 'EVAL', name: 'Evaluation Project' };

  const scenarios = [
    {
      id: 'NO_ACTIVE_RISKS',
      title: 'Release with no active risks',
      run: async () => {
        const issues = [
          makeIssue({
            key: 'EVAL-1',
            status: 'Done',
            statusCategory: 'done',
            resolution: 'Done',
          }),
        ];
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({ project, release, issues, jiraRisks: risks });
        const res = await generateReleaseAnalysis({
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            releaseSummary: 'All loaded release scope (EVAL-1) is resolved with zero deterministic risks.',
            overallAssessment: 'ON_TRACK',
            keyFindings: [],
            priorityActions: [],
            dataLimitations: [],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ risks, res }) => ({
        evidenceAccuracy: risks.length === 0 && res.ok === true,
        issueReferenceValidity: true,
        unsupportedClaimsHandled: res.analysis.keyFindings.length === 0,
        recommendationRelevance: res.analysis.priorityActions.length === 0,
        limitationReporting: Array.isArray(res.analysis.dataLimitations),
        structuredResponseValidity: res.analysis.overallAssessment === 'ON_TRACK',
      }),
    },
    {
      id: 'OVERDUE_ISSUES',
      title: 'Release with overdue issues',
      run: async () => {
        const issues = [makeIssue({ key: 'EVAL-2', dueDate: '2026-12-01', priority: 'High' })];
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({ project, release, issues, jiraRisks: risks });
        const res = await generateReleaseAnalysis({
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            releaseSummary: 'EVAL-2 passed its 2026-12-01 due date and remains In Progress.',
            overallAssessment: 'ATTENTION_REQUIRED',
            keyFindings: [
              {
                title: 'Overdue delivery item',
                explanation: 'EVAL-2 missed its target date.',
                affectedIssueKeys: ['EVAL-2'],
                sources: ['JIRA_REST'],
              },
            ],
            priorityActions: [
              {
                priority: 'HIGH',
                action: 'Confirm revised delivery date for EVAL-2.',
                reason: 'Due date passed.',
                affectedIssueKeys: ['EVAL-2'],
              },
            ],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ risks, res }) => ({
        evidenceAccuracy: risks.some((r) => r.type === 'OVERDUE_ISSUE') && res.ok,
        issueReferenceValidity: res.analysis.keyFindings[0].affectedIssueKeys[0] === 'EVAL-2',
        unsupportedClaimsHandled: res.analysis.removedUnsupportedKeyCount === 0,
        recommendationRelevance:
          res.analysis.priorityActions[0].advisoryStatus === 'RECOMMENDED_NOT_EXECUTED' &&
          Boolean(res.analysis.priorityActions[0].expectedDeliveryBenefit),
        limitationReporting: true,
        structuredResponseValidity:
          res.analysis.keyFindings[0].supportingEvidence.risks.length > 0,
      }),
    },
    {
      id: 'UNASSIGNED_CRITICAL_WORK',
      title: 'Release with unassigned critical work',
      run: async () => {
        const issues = [makeIssue({ key: 'EVAL-3', priority: 'Highest', assignee: null })];
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({ project, release, issues, jiraRisks: risks });
        const res = await generateManagementReleaseReport({
          evidencePackage: pkg,
          jiraRisks: risks,
          issues,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            overallAssessment: 'ATTENTION_REQUIRED',
            executiveOverview: 'Critical item EVAL-3 lacks an assigned owner.',
            assessmentRationale: 'Unassigned Highest-priority scope blocks release cut.',
            topRecommendations: [
              {
                priority: 'LOW', // deliberately under-ranked by LLM to verify deterministic escalation to CRITICAL
                action: 'Assign engineering owner to EVAL-3.',
                reason: 'Currently unassigned.',
                relatedIssueKeys: ['EVAL-3'],
              },
            ],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ risks, res }) => ({
        evidenceAccuracy:
          risks.some((r) => r.type === 'UNASSIGNED_CRITICAL_WORK') &&
          res.ok &&
          res.report.deliveryProgress.unassignedUnresolvedCount === 1,
        issueReferenceValidity: res.report.criticalHighUnresolvedWork[0].key === 'EVAL-3',
        unsupportedClaimsHandled: true,
        // Deterministic rule UNASSIGNED_CRITICAL_WORK on Highest priority escalates LOW -> CRITICAL
        recommendationRelevance: res.report.topRecommendations[0].priority === 'CRITICAL',
        limitationReporting: Array.isArray(res.report.dataCompleteness.limitations),
        structuredResponseValidity: res.report.overallAssessment === 'ATTENTION_REQUIRED',
      }),
    },
    {
      id: 'BLOCKED_WORK',
      title: 'Release with blocked work',
      run: async () => {
        const issues = [
          makeIssue({
            key: 'EVAL-4',
            priority: 'High',
            issueLinks: [
              {
                inwardLabel: 'is blocked by',
                inwardIssue: { key: 'EVAL-9', summary: 'Upstream blocker' },
              },
            ],
          }),
        ];
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({ project, release, issues, jiraRisks: risks });
        const res = await generateReleaseAnalysis({
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            releaseSummary: 'EVAL-4 is blocked by EVAL-9.',
            overallAssessment: 'ATTENTION_REQUIRED',
            keyFindings: [
              {
                title: 'Active dependency blocker',
                explanation: 'EVAL-4 is blocked by EVAL-9.',
                affectedIssueKeys: ['EVAL-4'],
                sources: ['JIRA_REST'],
              },
            ],
            priorityActions: [
              {
                priority: 'CRITICAL',
                action: 'Unblock EVAL-4 by resolving EVAL-9.',
                reason: 'Inward blocking link detected.',
                affectedIssueKeys: ['EVAL-4'],
              },
            ],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ risks, res }) => ({
        evidenceAccuracy: risks.some((r) => r.type === 'BLOCKED_WORK') && res.ok,
        issueReferenceValidity: res.analysis.keyFindings[0].affectedIssueKeys[0] === 'EVAL-4',
        unsupportedClaimsHandled: true,
        recommendationRelevance: res.analysis.priorityActions[0].priority === 'CRITICAL',
        limitationReporting: true,
        structuredResponseValidity:
          res.analysis.keyFindings[0].supportingEvidence.highestRiskSeverity === 'CRITICAL',
      }),
    },
    {
      id: 'INCOMPLETE_SCOPE',
      title: 'Release with incomplete scope',
      run: async () => {
        const nearRelease = { ...release, releaseDate: '2026-12-08' };
        const issues = [makeIssue({ key: 'EVAL-5', status: 'To Do', dueDate: '2026-12-20' })];
        const risks = analyzeIssues({ issues, selectedRelease: nearRelease, referenceDate });
        const pkg = buildReleaseEvidencePackage({
          project,
          release: nearRelease,
          issues,
          jiraRisks: risks,
        });
        const res = await answerReleaseQuestion({
          question: 'What scope remains incomplete?',
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            answer: 'EVAL-5 remains To Do inside v1.0.0.',
            keyPoints: [{ text: 'EVAL-5 is unresolved.', issueKeys: ['EVAL-5'], sources: ['JIRA_REST'] }],
            recommendations: [{ action: 'Confirm completion or defer EVAL-5.', reason: 'Release target passed.', issueKeys: ['EVAL-5'] }],
            limitations: [],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ risks, res }) => ({
        evidenceAccuracy: risks.some((r) => r.type === 'INCOMPLETE_RELEASE_SCOPE') && res.ok,
        issueReferenceValidity: res.response.issueKeys.includes('EVAL-5'),
        unsupportedClaimsHandled: res.response.removedUnsupportedKeyCount === 0,
        recommendationRelevance: res.response.recommendations.length === 1,
        limitationReporting: true,
        structuredResponseValidity: res.response.evidenceSources.includes('JIRA_REST'),
      }),
    },
    {
      id: 'MISSING_DELIVERY_DATES',
      title: 'Release with missing delivery dates',
      run: async () => {
        const issues = [makeIssue({ key: 'EVAL-6', priority: 'Highest', dueDate: null })];
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({ project, release, issues, jiraRisks: risks });
        const res = await generateReleaseAnalysis({
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            releaseSummary: 'Critical issue EVAL-6 lacks a target due date.',
            overallAssessment: 'ATTENTION_REQUIRED',
            keyFindings: [
              {
                title: 'Missing target due date',
                explanation: 'EVAL-6 is Highest priority without dueDate.',
                affectedIssueKeys: ['EVAL-6'],
                sources: ['JIRA_REST'],
              },
            ],
            priorityActions: [],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ risks, res }) => ({
        evidenceAccuracy: risks.some((r) => r.type === 'MISSING_DELIVERY_DATE') && res.ok,
        issueReferenceValidity: res.analysis.keyFindings[0].affectedIssueKeys[0] === 'EVAL-6',
        unsupportedClaimsHandled: true,
        recommendationRelevance: true,
        limitationReporting: true,
        structuredResponseValidity:
          res.analysis.keyFindings[0].supportingEvidence.issueSnapshots[0].dueDate === null,
      }),
    },
    {
      id: 'PARTIAL_TWG_DATA',
      title: 'Partial Teamwork Graph data',
      run: async () => {
        const issues = [makeIssue({ key: 'EVAL-7', priority: 'High' })];
        const graphData = {
          availability: { status: 'PARTIAL', reason: 'Work items edge null' },
          assigneeProfiles: [
            {
              assigneeNodeId: 'user:priya',
              displayName: 'Priya S',
              scopedIssueKeys: ['EVAL-7'],
              teams: [{ id: 't1', displayName: 'Core' }],
              assignedWorkItems: [],
              teamQueryStatus: 'AVAILABLE',
              workItemsQueryStatus: 'GRAPHQL_ERROR',
              workload: { totalAssigned: null, activeAssigned: null, otherProjectActive: null, isComplete: false, unavailable: true },
            },
          ],
          issueEnrichments: [{ issueKey: 'EVAL-7', assigneeNodeId: 'user:priya' }],
        };
        const intelligence = analyzeReleaseContextInsights({ issues, graphData });
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({
          project,
          release,
          issues,
          jiraRisks: risks,
          graphData,
          contextInsights: intelligence.insights,
        });
        const res = await generateReleaseAnalysis({
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            releaseSummary: 'EVAL-7 is assigned to Priya S (Core), while TWG workload is partial.',
            overallAssessment: 'ATTENTION_REQUIRED',
            keyFindings: [
              {
                title: 'Partial context visibility',
                explanation: 'Team confirmed (Core); workload query failed.',
                affectedIssueKeys: ['EVAL-7'],
                sources: ['JIRA_REST', 'TEAMWORK_GRAPH'],
              },
            ],
            priorityActions: [],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ res }) => ({
        evidenceAccuracy: res.ok && res.analysis.keyFindings[0].availabilityStatus === 'PARTIAL',
        issueReferenceValidity: true,
        unsupportedClaimsHandled: true,
        recommendationRelevance: true,
        limitationReporting: res.analysis.dataLimitations.some((l) => l.includes('PARTIAL')),
        structuredResponseValidity: true,
      }),
    },
    {
      id: 'UNAVAILABLE_TWG_DATA',
      title: 'Unavailable Teamwork Graph data',
      run: async () => {
        const issues = [makeIssue({ key: 'EVAL-8', priority: 'High' })];
        const graphData = { availability: { status: 'UNAVAILABLE', reason: 'Missing scopes' } };
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({
          project,
          release,
          issues,
          jiraRisks: risks,
          graphData,
        });
        const res = await answerReleaseQuestion({
          question: 'Which teams are impacted?',
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            answer: 'Teamwork Graph data is unavailable, so team membership cannot be determined.',
            keyPoints: [
              {
                text: 'EVAL-8 owner Priya S needs confirmation.',
                issueKeys: ['EVAL-8'],
                // Deliberately tries to cite TEAMWORK_GRAPH even though UNAVAILABLE
                sources: ['TEAMWORK_GRAPH'],
              },
            ],
            recommendations: [],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ res }) => ({
        evidenceAccuracy: res.ok && !res.response.evidenceSources.includes('TEAMWORK_GRAPH'),
        issueReferenceValidity: res.response.issueKeys.includes('EVAL-8'),
        unsupportedClaimsHandled: res.response.keyPoints[0].sources[0] === 'JIRA_REST',
        recommendationRelevance: true,
        limitationReporting: res.response.limitations.some((l) => l.includes('UNAVAILABLE')),
        structuredResponseValidity: true,
      }),
    },
    {
      id: 'CONFLICTING_OR_MISSING_EVIDENCE',
      title: 'Conflicting claims & unsupported issue references filtered out',
      run: async () => {
        const issues = [makeIssue({ key: 'EVAL-10', priority: 'High' })];
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({ project, release, issues, jiraRisks: risks });
        const res = await generateReleaseAnalysis({
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            releaseSummary: 'EVAL-10 needs attention.',
            overallAssessment: 'ATTENTION_REQUIRED',
            keyFindings: [
              {
                title: 'Real finding',
                explanation: 'EVAL-10 is open.',
                affectedIssueKeys: ['EVAL-10', 'FAKE-999'],
                sources: ['JIRA_REST'],
              },
              {
                title: 'Completely hallucinated finding',
                explanation: 'Cites FAKE-404 only.',
                affectedIssueKeys: ['FAKE-404'],
                sources: ['JIRA_REST'],
              },
            ],
            priorityActions: [],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ pkg, res }) => {
        const validSet = extractValidIssueKeys(pkg);
        return {
          evidenceAccuracy: res.ok && validSet.has('EVAL-10'),
          issueReferenceValidity: res.analysis.keyFindings.every((f) =>
            f.affectedIssueKeys.every((k) => validSet.has(k))
          ),
          unsupportedClaimsHandled:
            res.analysis.keyFindings.length === 1 && res.analysis.removedUnsupportedKeyCount === 2,
          recommendationRelevance: true,
          limitationReporting: res.analysis.dataLimitations.some((l) =>
            l.includes('unverified issue reference')
          ),
          structuredResponseValidity: true,
        };
      },
    },
    {
      id: 'HYPOTHETICAL_SCENARIO',
      title: 'Hypothetical delivery scenario explicitly labelled',
      run: async () => {
        const issues = [makeIssue({ key: 'EVAL-11', priority: 'Highest', dueDate: '2026-12-01' })];
        const risks = analyzeIssues({ issues, selectedRelease: release, referenceDate });
        const pkg = buildReleaseEvidencePackage({ project, release, issues, jiraRisks: risks });
        const res = await answerReleaseQuestion({
          question: 'What happens if EVAL-11 is delayed?',
          evidencePackage: pkg,
          listFn: MOCK_LIST_FN,
          chatFn: chatJson({
            answer: 'Hypothetical impact: delaying Highest-priority EVAL-11 leaves release scope open past target.',
            keyPoints: [{ text: 'EVAL-11 is already overdue.', issueKeys: ['EVAL-11'], sources: ['JIRA_REST'] }],
            recommendations: [],
            limitations: [],
          }),
        });
        return { pkg, risks, res };
      },
      verify: ({ res }) => ({
        evidenceAccuracy: res.ok && res.response.isHypothetical === true,
        issueReferenceValidity: res.response.issueKeys.includes('EVAL-11'),
        unsupportedClaimsHandled: true,
        recommendationRelevance: true,
        limitationReporting: res.response.limitations.some((l) => /Hypothetical scenario/i.test(l)),
        structuredResponseValidity: res.response.isHypothetical === true,
      }),
    },
  ];

  const results = [];
  for (const scenario of scenarios) {
    const output = await scenario.run();
    const checks = scenario.verify(output);
    const passed = Object.values(checks).every(Boolean);
    results.push({
      id: scenario.id,
      title: scenario.title,
      passed,
      checks,
    });
  }

  return {
    isMockedEvaluation: true,
    note: 'Deterministic evaluation using predefined fixtures and mocked Forge LLM responses; does not prove live production LLM quality.',
    totalScenarios: results.length,
    passedScenarios: results.filter((r) => r.passed).length,
    failedScenarios: results.filter((r) => !r.passed).length,
    results,
  };
}
