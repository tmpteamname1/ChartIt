import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatPrice } from '../src/utils/format.ts'

test('formatPrice preserves cents even when a decimal amount would lose precision as a number', () => {
  assert.equal(formatPrice('9007199254740991.01'), '9.007.199.254.740.991,01\u00a0€')
})
