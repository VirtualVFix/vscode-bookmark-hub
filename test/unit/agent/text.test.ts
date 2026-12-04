// The agent icon id. Every other test compares with `AGENT_ICON_ID`, so a new icon changes only the line below.
import * as assert from 'node:assert/strict';
import { AGENT_ICON_ID } from '../../../src/core/agent/text';

describe('AGENT_ICON_ID', () => {
  it('is the placeholder codicon until the designer picks one', () => {
    assert.equal(AGENT_ICON_ID, 'sparkle');
  });

  it('is a bare codicon id, not the $(name) label syntax', () => {
    assert.match(AGENT_ICON_ID, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});
