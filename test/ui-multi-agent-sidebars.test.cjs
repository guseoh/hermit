// 멀티 에이전트 좌·우 사이드바 UI/UX 개편 및 아이콘 시스템 통합·깨짐 방지 계약 시험.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

test('아이콘 깨짐 방지: .agent-tile 내부 SVG 크기 격리 및 명시도 충돌 제거', () => {
  const styles = read('styles.css');
  assert.doesNotMatch(styles, /\.work-tab \.work-tab-select \.workbench-icon \{/, '일반 탭 선택자가 agent-tile 내부 SVG를 덮어쓰면 안 된다');
  assert.match(styles, /\.work-tab \.work-tab-select > \.work-tab-icon \.workbench-icon \{/);

  const glyphsCss = read('renderer/styles/glyphs.css');
  assert.match(glyphsCss, /\.agent-tile \.agent-tile-icon \.workbench-icon,\n\.agent-tile \.agent-tile-icon svg \{\n  width: 100% !important;\n  height: 100% !important;/);

  const reviewWs = read('renderer/styles/review-workspace.css');
  assert.match(reviewWs, /:where\(\.workspace-panel, #terminal-rows, #results-panel\) \.icon-button svg \{/);
  assert.doesNotMatch(reviewWs, /:is\(\.workspace-panel,#terminal-rows,#results-panel\) \.icon-button svg \{/);
});

test('아이콘 일관성: agy-mark 단일화, 탭 중복 [>_] 제거, 유니코드 기호 SVG 교체', () => {
  assert.match(read('index.html'), /id="menu-agy"[^>]*>.*data-icon="agy-mark"/);
  assert.match(read('index.html'), /id="show-history"[^>]*>.*data-icon="history"/);
  assert.match(read('renderer/views/agent-usage.mjs'), /agy: \{ name: 'Antigravity', icon: 'agy-mark' \}/);
  assert.match(read('styles.css'), /\.workbench-icon\[data-icon-name="agy-mark"\]/);
  assert.match(read('panels.js'), /if \(item\.isAgentChat\) \{\n\s*const mode = document\.createElement\('span'\);/);
  assert.match(read('renderer/git/git-statusbar.mjs'), /setPanelIcon\(syncBtn, 'arrow-up-down'\)/);
  assert.match(read('renderer/views/agent-strip.mjs'), /setPanelIconSvg\(modelCaret, 'chevron-down'\)/);
  assert.match(read('renderer/views/agent-strip.mjs'), /setPanelIconSvg\(permCaret, 'chevron-down'\)/);
  assert.match(read('renderer/views/agent-strip.mjs'), /activityBtn\.hidden = altScreenActive \|\| actSummary\.totalActivities === 0;/);
});

test('왼쪽 사이드바 멀티 에이전트 플릿 우선: 활성 최상단, 대기 워크스페이스 접이식, 빈 프로젝트 화살표 방향, 현황판 복원', () => {
  const sidebar = read('renderer/workspace/sidebar.js');
  assert.match(sidebar, /const folded = isEmpty \? openEmptyProjectKey !== metaKey : \(!filtering && foldedProjects\.has\(metaKey\)\);/);
  assert.match(sidebar, /className = 'sidebar-dormant-toggle'/);
  assert.match(sidebar, /makeLaunchBtn\('Antigravity', 'agy'/);
  assert.match(sidebar, /window\.hermitApprovalDock\?\.decisionButtons\?\.\(item/);
  const sidebarCss = read('renderer/styles/sidebar.css');
  assert.doesNotMatch(sidebarCss, /#workspaces-panel \.sidebar-footer :is\([^)]*#show-agents[^)]*\)\s*\{\s*display:\s*none/);
  assert.doesNotMatch(sidebarCss, /#workspaces-panel \.sidebar-footer #show-agents::after \{/);
});

test('오른쪽 사이드바 멀티 에이전트 스코프 스위처: 전체 플릿 모드 ↔ 개별 패인 전환 및 통합 변경·결과·관제', () => {
  const header = read('renderer/views/review-header.mjs');
  assert.match(header, /isFleetMode: \(\) => Boolean\(fleetMode\)/);
  assert.match(header, /setFleetMode,/);
  assert.match(header, /selectPaneScope,/);
  assert.match(header, /function buildFleetSwitcher\(currentItem\)/);
  assert.match(header, /className = 'review-fleet-bar'|el\('div', 'review-fleet-bar'\)/);

  const exec = read('renderer/views/review-execution.mjs');
  assert.match(exec, /if \(window\.hermitReviewPin\?\.isFleetMode\?\.\(\)\)/);
  assert.match(exec, /fleet-overview-head/);
  assert.match(exec, /progress-status-card/);

  const review = read('renderer/workspace/review.js');
  assert.match(review, /async function renderFleetChangesOverview\(\)/);

  const renderer = read('renderer.js');
  assert.match(renderer, /const fleet = Boolean\(window\.hermitReviewPin\?\.isFleetMode\?\.\(\)\);/);
});

test('상단 탭바·브랜치 단일화·agent-strip TUI 캔버스 동화(A안)·하단 상태바 슬림화', () => {
  const shell = read('renderer/styles/shell.css');
  assert.match(shell, /\.workspace-panel \.pane-tabs \.work-tab \{[^}]*border-radius: var\(--r-md\);/);
  assert.match(shell, /\.workspace-panel \.pane-tabs \.work-tab\[data-active=true\] \{[^}]*var\(--sheen-top\)/);

  const wsCtx = read('renderer/views/workspace-context.mjs');
  assert.match(wsCtx, /v\.branch\.hidden = !branch \|\| \(collapsed\(\) && leaves\(\)\.length <= 1\);/);

  const stripJs = read('renderer/views/agent-strip.mjs');
  assert.match(stripJs, /strip\.dataset\.tuiFused = 'true';/);
  assert.match(stripJs, /branchChip\.hidden = true;/);
  assert.match(stripJs, /const isReadOnlyModel = modelUnsupported;/);
  assert.match(stripJs, /permBtn\.hidden = permUnsupported;/);

  const wsCss = read('renderer/styles/workspace.css');
  assert.match(wsCss, /\.terminal-pane \.agent-strip \{[^}]*height: 24px;[^}]*background: transparent;/);
  assert.match(wsCss, /\.agent-strip \.agent-strip-caret\[hidden\] \{\s*display: none;\s*\}/);

  const usageCss = read('renderer/styles/usage-button.css');
  assert.match(usageCss, /#agent-usage \.usage-all:has\(\.usage-agent\[data-active=true\]\) \.usage-agent:not\(\[data-active=true\]\) :is\(\.usage-name, \.usage-reset, \.usage-block-gauge\)/);
  assert.match(usageCss, /#agent-usage #sleep-button:not\(\[data-active=true\]\) #sleep-label \{ display: none; \}/);

  const sidebarCss = read('renderer/styles/sidebar.css');
  assert.match(sidebarCss, /#terminal-view #terminal-state-filter \.state-chip-tile:not\(\[hidden\]\) \{[^}]*flex-direction:row;/);
});

test('모델·추론 수준 팝오버 UI/UX 개편: UI 폰트 복원, 모델→목록→추론 순서, 라벨 눈금, agy 배지 분리', () => {
  const overlays = read('renderer/styles/overlays.css');
  assert.match(overlays, /\.composer-model-popover \{[^}]*font-family: var\(--font\);/);
  assert.match(overlays, /\.composer-model-popover \.cmp-model-toggle \{[^}]*order: 1;/);
  assert.match(overlays, /\.composer-model-popover \.cmp-model-list \{[^}]*order: 2;/);
  assert.match(overlays, /\.composer-model-popover \.cmp-effort-card \{[^}]*order: 3;/);
  assert.match(overlays, /\.composer-model-popover \.cmp-effort-step-label/);

  const composer = read('renderer/views/composer-bar.mjs');
  assert.match(composer, /cmp-model-toggle-kicker/);
  assert.match(composer, /cmp-row-badge/);
  assert.match(composer, /cmp-effort-card/);
  assert.match(composer, /cmp-effort-step-label/);
  assert.match(composer, /선택한 agy 모델에 추론 강도/);
});
