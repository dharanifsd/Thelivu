import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const TOKENS_CSS_PATH = path.resolve('static/main-custom-ui/src/styles/tokens.css');
const DASHBOARD_CSS_PATH = path.resolve('static/main-custom-ui/src/styles/dashboard.css');
const SIGNALS_JSX_PATH = path.resolve(
  'static/main-custom-ui/src/components/OrganizationalDeliverySignals.jsx'
);

const tokensCss = fs.readFileSync(TOKENS_CSS_PATH, 'utf8');
const dashboardCss = fs.readFileSync(DASHBOARD_CSS_PATH, 'utf8');
const signalsJsx = fs.readFileSync(SIGNALS_JSX_PATH, 'utf8');

function extractRuleBlock(css, selectorPattern) {
  const escaped = selectorPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'm'));
  return match ? match[1] : '';
}

/**
 * Computes effective .tl-signals-container inline width inside the Jira Admin Page
 * shell (.tl-sidebar 252px above 820px + .tl-content & .tl-card__body horizontal padding)
 * and resolves the container-query column count (`1`, `2`, or `3`).
 */
function simulateSignalsContainerColumns(iframeWidthPx) {
  const sidebarWidth = iframeWidthPx > 820 ? 252 : 0;
  const contentPadding = iframeWidthPx <= 540 ? 32 : 48; // .tl-content 16px*2 vs 24px*2
  const cardPaddingAndBorder = 42; // .tl-card__body 20px*2 + 2px borders
  const containerWidth = Math.max(0, iframeWidthPx - sidebarWidth - contentPadding - cardPaddingAndBorder);

  if (containerWidth >= 820) {
    return { iframeWidthPx, containerWidth, columns: 3 };
  }
  if (containerWidth >= 520) {
    return { iframeWidthPx, containerWidth, columns: 2 };
  }
  return { iframeWidthPx, containerWidth, columns: 1 };
}

test('Badge styles enforce max-width: 100% and multi-line wrapping to prevent card overflow', () => {
  const badgeBlock = extractRuleBlock(tokensCss, '.tl-badge');
  assert.ok(badgeBlock.includes('max-width: 100%'), '.tl-badge must set max-width: 100%');
  assert.ok(badgeBlock.includes('box-sizing: border-box'), '.tl-badge must set box-sizing: border-box');
  assert.ok(badgeBlock.includes('white-space: normal'), '.tl-badge must set white-space: normal');
  assert.ok(
    badgeBlock.includes('overflow-wrap: break-word'),
    '.tl-badge must allow overflow-wrap: break-word without breaking short words inside tables'
  );
  assert.ok(badgeBlock.includes('flex-wrap: wrap'), '.tl-badge must allow flex-wrap: wrap');
});

test('Organizational Delivery Signals container uses CSS container queries with minmax(0, 1fr)', () => {
  const containerBlock = extractRuleBlock(dashboardCss, '.tl-signals-container');
  const gridBlock = extractRuleBlock(dashboardCss, '.tl-signals-grid');
  const cardBlock = extractRuleBlock(dashboardCss, '.tl-signal-card');
  const releaseCardBlock = extractRuleBlock(dashboardCss, '.tl-release-card');

  assert.ok(containerBlock.includes('container-type: inline-size'), 'Must enable inline-size container queries');
  assert.ok(containerBlock.includes('min-width: 0'), 'Container must prevent min-content overflow');
  assert.ok(gridBlock.includes('display: grid'), 'Must use CSS Grid');
  assert.ok(gridBlock.includes('minmax(min(100%, 260px), 1fr)'), 'Grid fallback must use minmax with 1fr');
  assert.ok(cardBlock.includes('min-width: 0'), 'Signal cards must enforce min-width: 0');
  assert.ok(cardBlock.includes('box-sizing: border-box'), 'Signal cards must enforce box-sizing: border-box');
  assert.ok(cardBlock.includes('height: 100%'), 'Signal cards must keep equal row height');
  assert.ok(releaseCardBlock.includes('min-width: 0'), 'Base cards must enforce min-width: 0');

  assert.match(dashboardCss, /@container signals-container \(max-width:\s*519px\)[\s\S]*minmax\(0,\s*1fr\)/);
  assert.match(dashboardCss, /@container signals-container \(min-width:\s*520px\)\s*and\s*\(max-width:\s*819px\)[\s\S]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(dashboardCss, /@container signals-container \(min-width:\s*820px\)[\s\S]*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
});

test('OrganizationalDeliverySignals.jsx uses responsive container and non-overflowing footer structure', () => {
  assert.ok(signalsJsx.includes('tl-signals-container'), 'Must wrap grid in .tl-signals-container');
  assert.ok(signalsJsx.includes('tl-signal-card'), 'Must apply .tl-signal-card');
  assert.ok(signalsJsx.includes('tl-signal-card__source'), 'Must wrap source badge in .tl-signal-card__source');
  assert.ok(!signalsJsx.includes("style={{ fontSize: 20 }}"), 'Avoid inline count styling in favor of class');
});

test('Container-width breakpoint schedule stays uncramped across Jira Admin Page iframe widths (1200, 900, 650, 480, 375)', () => {
  const results = [1200, 900, 650, 480, 375].map(simulateSignalsContainerColumns);

  // 1200px iframe -> 858px container -> 3 cols (~276px each)
  assert.equal(results[0].columns, 3);
  assert.ok(results[0].containerWidth / results[0].columns >= 260);

  // 900px iframe -> 558px container -> 2 cols (~272px each)
  assert.equal(results[1].columns, 2);
  assert.ok(results[1].containerWidth / results[1].columns >= 250);

  // 650px iframe -> sidebar collapsed -> 560px container -> 2 cols (~273px each)
  assert.equal(results[2].columns, 2);
  assert.ok(results[2].containerWidth / results[2].columns >= 250);

  // 480px & 375px -> 1 col, zero horizontal overflow
  assert.equal(results[3].columns, 1);
  assert.equal(results[4].columns, 1);
});
