import { describe, expect, it } from 'vitest';
import { computeSwipeOffset, SWIPE_MAX_PX, SWIPE_TRIGGER_PX } from '../../src/components/messages/SwipeReplyBubble';

describe('Swipe-to-Reply Gesture Math', () => {
  it('tracks rightward swipe for incoming bubbles and ignores leftward drag', () => {
    expect(computeSwipeOffset(-30, 'right')).toBe(0);
    expect(computeSwipeOffset(0, 'right')).toBe(0);
    expect(computeSwipeOffset(32, 'right')).toBe(32);
    expect(computeSwipeOffset(SWIPE_TRIGGER_PX, 'right')).toBe(SWIPE_TRIGGER_PX);
  });

  it('tracks leftward swipe for outgoing bubbles and ignores rightward drag', () => {
    expect(computeSwipeOffset(30, 'left')).toBe(0);
    expect(computeSwipeOffset(0, 'left')).toBe(0);
    expect(computeSwipeOffset(-32, 'left')).toBe(-32);
    expect(computeSwipeOffset(-SWIPE_TRIGGER_PX, 'left')).toBe(-SWIPE_TRIGGER_PX);
  });

  it('applies resistance past trigger threshold and clamps at SWIPE_MAX_PX', () => {
    const pastTriggerRight = computeSwipeOffset(SWIPE_TRIGGER_PX + 20, 'right');
    expect(pastTriggerRight).toBeGreaterThan(SWIPE_TRIGGER_PX);
    expect(pastTriggerRight).toBeLessThan(SWIPE_TRIGGER_PX + 20);
    expect(computeSwipeOffset(500, 'right')).toBe(SWIPE_MAX_PX);

    const pastTriggerLeft = computeSwipeOffset(-(SWIPE_TRIGGER_PX + 20), 'left');
    expect(pastTriggerLeft).toBeLessThan(-SWIPE_TRIGGER_PX);
    expect(pastTriggerLeft).toBeGreaterThan(-(SWIPE_TRIGGER_PX + 20));
    expect(computeSwipeOffset(-500, 'left')).toBe(-SWIPE_MAX_PX);
  });
});
