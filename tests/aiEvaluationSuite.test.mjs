import test from 'node:test';
import assert from 'node:assert/strict';
import { runAiEvaluationSuite } from '../src/services/aiEvaluationSuite.js';
import { buildPrioritizedRecommendations } from '../src/services/recommendationService.js';
import { generateManagementReleaseReport } from '../src/services/managementReportService.js';
import { buildReleaseEvidencePackage } from '../src/services/releaseEvidenceBuilder.js';
import {
  enrichRiskWithExplanation,
  formatManagementReportMarkdown,
} from '../static/main-custom-ui/src/utils/riskExplainability.js';

const mockListFn = async () => ({
  models: [{ model: 'claude-sonnet-5-5', status: 'active', class: 'sonnet' }],
});

test('Phase 4C AI evaluation suite passes all 10 deterministic scenarios', async () => {
  const summary = await runAiEvaluationSuite({ referenceDate: '2026-12-10' });
  assert.equal(summary.isMockedEvaluation, true);
  assert.equal(summary.totalScenarios, 10);
  assert.equal(summary.failedScenarios, 0);
  assert.equal(summary.passedScenarios, 10);
});

test('buildPrioritizedRecommendations escalates priority using deterministic risk severity and marks advisory status', () => {
  const pkg = buildReleaseEvidencePackage({
    project: { key: 'TDE', name: 'Demo' },
    release: { id: '1', name: 'v1.0.0' },
    issues: [{ id: '1', key: 'TDE-1', summary: 'Blocked auth', status: 'Blocked', priority: 'Highest' }],
    jiraRisks: [
      { id: 'BLOCKED_WORK:TDE-1', type: 'BLOCKED_WORK', severity: 'CRITICAL', issueKey: 'TDE-1' },
    ],
  });

  const recs = buildPrioritizedRecommendations({
    rawActions: [
      { action: 'Update minor docs', priority: 'LOW', relatedIssueKeys: [] },
      { action: 'Resolve blocker for TDE-1', priority: 'LOW', relatedIssueKeys: ['TDE-1'] },
    ],
    evidencePackage: pkg,
    maxCount: 3,
  });

  assert.equal(recs.length, 2);
  // TDE-1 escalated to CRITICAL from BLOCKED_WORK and sorted first
  assert.equal(recs[0].relatedIssueKeys[0], 'TDE-1');
  assert.equal(recs[0].priority, 'CRITICAL');
  assert.equal(recs[0].advisoryStatus, 'RECOMMENDED_NOT_EXECUTED');
  assert.match(recs[0].expectedDeliveryBenefit, /dependency bottlenecks/i);
});

test('generateManagementReleaseReport produces grounded report, tracks usage separately, and formats copyable Markdown', async () => {
  const issues = [
    {
      id: '101',
      key: 'TDE-1',
      summary: 'Fix auth timeout',
      status: 'In Progress',
      statusCategory: 'indeterminate',
      priority: 'Highest',
      dueDate: '2026-12-01',
      assignee: { displayName: 'Priya S' },
      fixVersions: [{ id: '1', name: 'v1.0.0' }],
    },
    {
      id: '102',
      key: 'TDE-2',
      summary: 'Done docs',
      status: 'Done',
      statusCategory: 'done',
      priority: 'Low',
      resolution: 'Done',
    },
  ];
  const jiraRisks = [
    {
      id: 'OVERDUE_ISSUE:TDE-1',
      type: 'OVERDUE_ISSUE',
      title: 'Overdue issue',
      description: 'Due date passed.',
      severity: 'HIGH',
      issueKey: 'TDE-1',
      recommendedAction: 'Confirm revised delivery date.',
    },
  ];
  const pkg = buildReleaseEvidencePackage({
    project: { key: 'TDE', name: 'Demo Engineering' },
    release: { id: '1', name: 'v1.0.0', releaseDate: '2026-12-20' },
    issues,
    jiraRisks,
    graphData: { availability: { status: 'UNAVAILABLE', reason: 'Test unavailable' } },
  });

  const reportRes = await generateManagementReleaseReport({
    evidencePackage: pkg,
    jiraRisks,
    issues,
    listFn: mockListFn,
    chatFn: async () => ({
      usage: { input_tokens: 900, output_tokens: 240, total_tokens: 1140 },
      choices: [
        {
          finish_reason: 'end_turn',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              overallAssessment: 'ATTENTION_REQUIRED',
              executiveOverview: 'Release v1.0.0 requires attention due to overdue Highest-priority TDE-1.',
              assessmentRationale: 'One of two issues remains open past due date.',
              topRecommendations: [
                {
                  priority: 'HIGH',
                  action: 'Confirm TDE-1 delivery date with Priya S.',
                  reason: 'Overdue Highest-priority blocker.',
                  relatedIssueKeys: ['TDE-1', 'FAKE-10'],
                  expectedBenefit: 'Restores schedule visibility.',
                },
              ],
            }),
          },
        },
      ],
    }),
  });

  assert.equal(reportRes.ok, true);
  assert.equal(reportRes.requestType, 'MANAGEMENT_REPORT');
  assert.deepEqual(reportRes.usage, { inputTokens: 900, outputTokens: 240, totalTokens: 1140 });
  assert.equal(reportRes.report.deliveryProgress.totalIssues, 2);
  assert.equal(reportRes.report.deliveryProgress.completionPercent, 50);
  assert.equal(reportRes.report.criticalHighUnresolvedWork.length, 1);
  assert.deepEqual(reportRes.report.topRecommendations[0].relatedIssueKeys, ['TDE-1']);
  assert.equal(reportRes.report.organizationalContextSignals.availabilityStatus, 'UNAVAILABLE');

  const md = formatManagementReportMarkdown(reportRes.report, reportRes.generatedAt);
  assert.match(md, /THELIVU Release Report/);
  assert.match(md, /TDE-1/);
  assert.match(md, /Advisory/);

  // Explainability enrichment check
  const explained = enrichRiskWithExplanation(jiraRisks[0], issues);
  assert.match(explained.ruleLabel, /Rule 1/);
  assert.equal(explained.supportingFields.assignee, 'Priya S');
});
