import { expect, test } from 'claude-code/testing'

import { slotLeft } from '../hooks/footer'

test('slotLeft places from the terminal width the status line wrote, not the narrower conversation width', () => {
  const slot = { top: 1, col: 13 }
  expect(slotLeft({ ...slot, columns: 236 }, 130, [])).toBe(slotLeft(slot, 236, []))
  expect(slotLeft(slot, 130, [])).toBe(13 + 2 - (130 - 3))
})
