import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('JussPay founder OS is permanently non-transactional and founder-gated', () => {
  const agents = read('AGENTS.md');
  const makeover = read('.agents/skills/jusspay-makeover-os/SKILL.md');
  const superthink = read('.agents/skills/jusspay-superthink-os/SKILL.md');
  const superspeed = read('.agents/skills/jusspay-superspeed-os/SKILL.md');

  assert.match(agents, /\/superthink/);
  assert.match(agents, /\/superspeed/);
  assert.match(agents, /\/makeover/);
  assert.match(agents, /no agent may ever move anyone's money/i);
  assert.match(makeover, /no agent may ever move anyone's money/i);
  assert.match(makeover, /even with founder approval/i);
  assert.match(makeover, /notify the founder/i);
  assert.match(makeover, /fail closed/i);
  assert.match(superthink, /never move money/i);
  assert.match(superspeed, /No real payment API execution/i);
});
