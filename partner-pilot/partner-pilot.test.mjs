import test from 'node:test';
import assert from 'node:assert/strict';
import { commissionMinor } from './partner-pilot.mjs';
test('calculates cumulative commission on net collected revenue, including refunds', () => { assert.equal(commissionMinor({ collectedMinor: 1000, refundedMinor: 200, basisPoints: 2000 }), 160); });
test('rejects invalid amounts and unapproved rate shape', () => { for (const x of [{ collectedMinor: 100, refundedMinor: 101, basisPoints: 2000 }, { collectedMinor: 100, refundedMinor: 0, basisPoints: 10001 }, { collectedMinor: 1.5, refundedMinor: 0, basisPoints: 100 }]) assert.throws(() => commissionMinor(x)); });
test('integer rounding remains exact at safe-integer boundary', () => { assert.equal(commissionMinor({ collectedMinor: Number.MAX_SAFE_INTEGER, refundedMinor: 0, basisPoints: 10000 }), Number.MAX_SAFE_INTEGER); });
