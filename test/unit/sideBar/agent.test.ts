// Agent bookmarks (`source: "agent"`) in the side bar's pure parts: tooltip, aria label, search and the tree's diff.
import * as assert from 'node:assert/strict';
import { matchesFilter } from '../../../src/core/sideBar/filter';
import { bookmarkAriaLabel, bookmarkTooltip } from '../../../src/core/sideBar/rows';
import { buildTree, changedNodes, type RefreshTargets, type TreeInput } from '../../../src/core/sideBar/tree';
import { keyOf, type Bookmark } from '../../../src/model';
import { mark, options, project, render } from './helpers';

/** The tooltip line and the aria label part an agent row adds. The designer may reword them: change them here. */
const AGENT_TOOLTIP_LINE = 'Added by an agent';
const AGENT_ARIA_PART = 'added by an agent';

const alpha = project('alpha');

/** `bookmark` with the agent mark. */
function agent(bookmark: Bookmark): Bookmark {
  return { ...bookmark, source: 'agent' };
}

// Line 12, column 5 when shown 1-based.
const labeledUser = mark(alpha, 'b1', 'src/main.ts', 11, { column: 4, label: 'Parse config', lineText: 'const options = read();' });
const labeledAgent = agent(labeledUser);
const unlabeledAgent = agent(mark(alpha, 'b2', 'src/main.ts', 11, { column: 4, lineText: 'const options = read();' }));

describe('bookmarkTooltip: agent bookmarks', () => {
  it('adds the agent line right after the label line', () => {
    assert.equal(bookmarkTooltip(labeledAgent), `Parse config\n${AGENT_TOOLTIP_LINE}\n/w/alpha/src/main.ts:12:5\nconst options = read();`);
  });

  it('puts the agent line first for an unlabeled agent bookmark', () => {
    assert.equal(bookmarkTooltip(unlabeledAgent), `${AGENT_TOOLTIP_LINE}\n/w/alpha/src/main.ts:12:5\nconst options = read();`);
  });

  it('keeps the agent line when the line text is empty', () => {
    assert.equal(bookmarkTooltip({ ...labeledAgent, lineText: '' }), `Parse config\n${AGENT_TOOLTIP_LINE}\n/w/alpha/src/main.ts:12:5`);
  });

  it('has no agent line for a user bookmark', () => {
    assert.ok(!bookmarkTooltip(labeledUser).includes(AGENT_TOOLTIP_LINE));
  });
});

describe('bookmarkAriaLabel: agent bookmarks', () => {
  it('says the bookmark was added by an agent after the file name', () => {
    assert.equal(bookmarkAriaLabel(labeledAgent, false), `Parse config, line 12, column 5, main.ts, ${AGENT_ARIA_PART}`);
  });

  it('says added by an agent before file not found in a missing file', () => {
    assert.equal(bookmarkAriaLabel(labeledAgent, true), `Parse config, line 12, column 5, main.ts, ${AGENT_ARIA_PART}, file not found`);
  });

  it('leaves the aria label of a user bookmark unchanged', () => {
    assert.equal(bookmarkAriaLabel(labeledUser, false), 'Parse config, line 12, column 5, main.ts');
  });
});

describe('matchesFilter: agent bookmarks', () => {
  // Neither the label, the file name nor the line text contains "agent" or any of the queries below.
  const userMark = mark(alpha, 'b3', 'src/util.ts', 2, { label: 'Retry here', lineText: 'return fetch(url);' });
  const agentMark = agent(userMark);

  it('matches an agent bookmark by the word agent', () => {
    assert.equal(matchesFilter(agentMark, 'agent'), true);
  });

  it('ignores case and surrounding spaces in the agent query', () => {
    assert.equal(matchesFilter(agentMark, '  AGENT '), true);
  });

  it('matches an agent bookmark by a part of the word agent', () => {
    assert.equal(matchesFilter(agentMark, 'gen'), true);
  });

  it('does not match a user bookmark by the word agent', () => {
    assert.equal(matchesFilter(userMark, 'agent'), false);
  });

  it('does not match an agent bookmark by a query longer than the word agent', () => {
    assert.equal(matchesFilter(agentMark, 'agents'), false);
  });

  it('still matches an agent bookmark by its label', () => {
    assert.equal(matchesFilter(agentMark, 'retry'), true);
  });

  it('still matches a user bookmark whose label contains agent', () => {
    assert.equal(matchesFilter(mark(alpha, 'b4', 'src/util.ts', 3, { label: 'Ask the agent', lineText: 'x' }), 'agent'), true);
  });

  it('keeps an agent bookmark and drops a user one when the tree is filtered by agent', () => {
    const input: TreeInput = {
      openProjects: [alpha],
      openBookmarks: [agent(mark(alpha, 'a1', 'a.ts', 0)), mark(alpha, 'a2', 'a.ts', 4), mark(alpha, 'c1', 'c.ts', 0)],
    };
    assert.deepEqual(render(buildTree(input, options({ filter: 'agent' }))), ['file /w/alpha/a.ts', '  bookmark a1']);
  });
});

describe('changedNodes: agent mark', () => {
  const a1 = mark(alpha, 'a1', 'a.ts', 0);
  const a2 = mark(alpha, 'a2', 'a.ts', 4);
  const single: TreeInput = { openProjects: [alpha], openBookmarks: [a1, a2] };

  /** The ids of refresh targets, sorted, or `'all'`. */
  function targetIds(targets: RefreshTargets): 'all' | string[] {
    return targets === 'all' ? 'all' : targets.map((node) => node.id).sort();
  }

  it("gives only that bookmark's row when a bookmark gets the agent mark", () => {
    const next = buildTree({ ...single, openBookmarks: [a1, agent(a2)] }, options());
    assert.deepEqual(targetIds(changedNodes(buildTree(single, options()), next)), [next.bookmarkNode(keyOf(a2))?.id]);
  });

  it("gives only that bookmark's row when the agent mark is removed", () => {
    const before = buildTree({ ...single, openBookmarks: [a1, agent(a2)] }, options());
    const next = buildTree(single, options());
    assert.deepEqual(targetIds(changedNodes(before, next)), [next.bookmarkNode(keyOf(a2))?.id]);
  });

  it('gives no rows when both trees have the same agent bookmarks', () => {
    const input: TreeInput = { ...single, openBookmarks: [a1, agent(a2)] };
    assert.deepEqual(changedNodes(buildTree(input, options()), buildTree(input, options())), []);
  });
});
