import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {FULL_SCENE_CSS} from '../scenery-fit.mjs';
const worker = readFileSync(new URL('../worker.mjs',import.meta.url),'utf8');
test('full scenery preserves artwork aspect ratio and avoids cropping',()=>{
  assert.match(FULL_SCENE_CSS,/#landing \.scene-shell\s*\{/);
  assert.match(FULL_SCENE_CSS,/width:\s*min\(100%,\s*calc\(100dvh \* 16 \/ 9\)\)/);
  assert.match(FULL_SCENE_CSS,/aspect-ratio:\s*16 \/ 9/);
  assert.match(FULL_SCENE_CSS,/\.scene-art\s*\{[^}]*background-size:\s*contain/s);
  assert.doesNotMatch(FULL_SCENE_CSS,/background-size:\s*cover/);
});
test('portrait variant fits 680x941 art without distortion',()=>{
  assert.match(FULL_SCENE_CSS,/:has\(\.rotating-earth\)/);
  assert.match(FULL_SCENE_CSS,/aspect-ratio:\s*680 \/ 941/);
});
test('public Worker injects fit CSS only into the HTML presentation',()=>{
  assert.match(worker,/\.on\('head',/);
  assert.match(worker,/full-scene-viewport-fit/);
  assert.match(worker,/FULL_SCENE_CSS/);
  assert.match(worker,/if\s*\(path\s*===\s*'\/account\/session'\)/);
  assert.match(worker,/if\s*\(path\.startsWith\('\/api\/account\/'\)\)/);
});
test('live checkout and payment Worker routing remain out of scope',()=>{
  assert.doesNotMatch(FULL_SCENE_CSS,/(stripe|checkout|payments_enabled|fetch\()/i);
});