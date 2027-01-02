import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../'+p, import.meta.url), 'utf8');
const skills = [
  read('skills/local-jusspay-superthink/SKILL.md'),
  read('skills/local-jusspay-superspeed/SKILL.md'),
  read('skills/local-jusspay-makeover/SKILL.md'),
];
const ops = read('skills/local-jusspay-ops/SKILL.md');
test('JussPay OS modes preserve fail-closed payment authority', () => {
  for (const text of skills) {
    assert.match(text, /^# .*OS/im);
    assert.match(text, /## Tiers/);
    assert.match(text, /## Commands/);
    assert.match(text, /## Authority and killswitches/);
    assert.match(text, /global-founder-stop/);
    assert.match(text, /No agent may move anyone's money/);
  }
  for (const command of ['/superthink', '/superspeed', '/makeover']) assert.ok(ops.includes(command));
  assert.match(skills.join('\n'), /charges-off/);
});
