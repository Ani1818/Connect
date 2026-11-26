import React, { useRef, useState } from 'react';
import { Reply } from 'lucide-react';

export const SWIPE_LOCK_PX = 8;
export const SWIPE_TRIGGER_PX = 48;
export const SWIPE_MAX_PX = 76;

export function computeSwipeOffset(rawDx: number, direction: 'right' | 'left'): number {
  const signed = direction === 'right' ? Math.max(0, rawDx) : Math.min(0, rawDx);
  const abs = Math.abs(signed);
  const damped = abs <= SWIPE_TRIGGER_PX ? abs : SWIPE_TRIGGER_PX + (abs - SWIPE_TRIGGER_PX) * 0.45;
  const clamped = Math.min(SWIPE_MAX_PX, damped);
  return clamped === 0 ? 0 : clamped * (direction === 'right' ? 1 : -1);
}

interface SwipeReplyBubbleProps {
  disabled?: boolean;
  direction: 'right' | 'left';
  onReply: () => void;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

export function SwipeReplyBubble({
  disabled = false,
  direction,
  onReply,
  children,
  className = '',
  style,
}: SwipeReplyBubbleProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const offsetRef = useRef(0);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    locked: 'none' | 'horizontal' | 'vertical';
    thresholdCrossed: boolean;
  } | null>(null);

  const absOffset = Math.abs(offsetX);
  const progress = Math.min(1, absOffset / SWIPE_TRIGGER_PX);
  const thresholdReached = absOffset >= SWIPE_TRIGGER_PX;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, audio, video, input, select, textarea')) return;

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      locked: 'none',
      thresholdCrossed: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const rawDx = e.clientX - drag.startX;
    const rawDy = e.clientY - drag.startY;

    if (drag.locked === 'none') {
      if (Math.abs(rawDx) < SWIPE_LOCK_PX && Math.abs(rawDy) < SWIPE_LOCK_PX) return;
      const validDir = direction === 'right' ? rawDx > 0 : rawDx < 0;
      if (Math.abs(rawDx) > Math.abs(rawDy) * 1.15 && validDir) {
        drag.locked = 'horizontal';
        setIsDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore environments where synthetic pointers cannot be captured
        }
      } else {
        drag.locked = 'vertical';
        return;
      }
    }

    if (drag.locked !== 'horizontal') return;

    const nextOffset = computeSwipeOffset(rawDx, direction);
    offsetRef.current = nextOffset;
    setOffsetX(nextOffset);

    if (Math.abs(nextOffset) >= SWIPE_TRIGGER_PX) {
      if (!drag.thresholdCrossed) {
        drag.thresholdCrossed = true;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(10);
          } catch {
            // Vibration unavailable
          }
        }
      }
    } else {
      drag.thresholdCrossed = false;
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const shouldTrigger = drag.locked === 'horizontal' && Math.abs(offsetRef.current) >= SWIPE_TRIGGER_PX;
    dragRef.current = null;
    offsetRef.current = 0;
    setIsDragging(false);
    setOffsetX(0);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer capture cleanup
    }

    if (shouldTrigger) {
      onReply();
    }
  };

  return (
    <div className={`relative flex items-center w-full ${direction === 'left' ? 'justify-end' : 'justify-start'}`}>
      {!disabled && absOffset > 2 && (
        <div
          aria-hidden="true"
          style={{
            opacity: progress,
            transform: `scale(${0.65 + progress * 0.45})`,
          }}
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
            direction === 'right' ? 'left-1' : 'right-1'
          } ${
            thresholdReached
              ? 'bg-[#6C4CE3] text-white shadow-[0_0_14px_rgba(108,76,227,0.65)]'
              : 'clay-secondary text-[#8CCBFF]'
          }`}
        >
          <Reply className="w-4 h-4" />
        </div>
      )}

      <div
        data-swipe-reply-bubble="true"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        style={{
          ...style,
          transform: offsetX !== 0 ? `translate3d(${offsetX}px, 0, 0)` : undefined,
        }}
        className={`touch-pan-y ${isDragging ? 'transition-none select-none cursor-grabbing' : 'transition-transform duration-200 ease-out'} ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
