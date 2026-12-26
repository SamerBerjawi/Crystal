import React, { useState, useCallback, useRef } from 'react';
import { motion } from 'motion/react';
import Icon from './ui/Icon';
import { haptics } from '../utils/haptics';

interface PullToRefreshProps {
  children: React.ReactNode;
  /** Async callback triggered when pull-to-refresh activates */
  onRefresh: () => Promise<void>;
  /** Whether PTR is enabled (default: true) */
  enabled?: boolean;
  /** Pull distance in px required to trigger refresh (default: 80) */
  threshold?: number;
  /** Additional className for the container */
  className?: string;
}

/**
 * Pull-to-Refresh wrapper — Apple HIG.
 *
 * Wraps a scrollable container and shows a spinner when the user
 * pulls down from the top. Uses native touch events for smooth
 * iOS-like feel.
 *
 * Note: Only works on mobile (touch devices). On desktop, this
 * simply renders children.
 */
const findScrollContainer = (el: HTMLElement | null): HTMLElement | null => {
  let node: HTMLElement | null = el;
  while (node && node !== document.body) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight >= node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return document.getElementById('main-content');
};

const PullToRefresh: React.FC<PullToRefreshProps> = ({
  children,
  onRefresh,
  enabled = true,
  threshold = 80,
  className = '',
}) => {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const startY = useRef(0);
  const startX = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const isPulling = useRef(false);
  const pullDistanceRef = useRef(0);
  const didVibrateRef = useRef(false);

  const setPull = (distance: number) => {
    pullDistanceRef.current = distance;
    setPullDistance(distance);
  };

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!enabled || isRefreshing || e.touches.length > 1) return;
      const scroller = findScrollContainer(containerRef.current);
      if (scroller && scroller.scrollTop > 0) return;

      scrollContainerRef.current = scroller;
      startY.current = e.touches[0].clientY;
      startX.current = e.touches[0].clientX;
      isPulling.current = true;
      didVibrateRef.current = false;
    },
    [enabled, isRefreshing]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!isPulling.current || !enabled || isRefreshing) return;
      if (e.touches.length > 1) {
        isPulling.current = false;
        setPull(0);
        return;
      }

      const scroller = scrollContainerRef.current;
      if (scroller && scroller.scrollTop > 0) {
        isPulling.current = false;
        setPull(0);
        return;
      }

      const diffY = e.touches[0].clientY - startY.current;
      const diffX = e.touches[0].clientX - startX.current;

      // Cancel pull when the gesture is predominantly horizontal so tab swipes win cleanly.
      if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 10) {
        isPulling.current = false;
        setPull(0);
        return;
      }

      if (diffY > 0) {
        // Apply diminishing returns for overscroll feel
        const dampened = Math.min(diffY * 0.5, threshold * 1.5);
        if (dampened >= threshold && !didVibrateRef.current) {
          didVibrateRef.current = true;
          haptics.impact('medium');
        }
        setPull(dampened);
      } else if (pullDistanceRef.current > 0) {
        setPull(0);
      }
    },
    [enabled, isRefreshing, threshold]
  );

  const handleTouchEnd = useCallback(async () => {
    if (!isPulling.current) return;
    isPulling.current = false;
    didVibrateRef.current = false;
    const distance = pullDistanceRef.current;

    if (distance >= threshold && !isRefreshing) {
      setIsRefreshing(true);
      setPull(threshold * 0.6); // Hold at spinner position

      try {
        await onRefresh();
      } catch {
        // Silently handle errors
      }

      setIsRefreshing(false);
    }

    setPull(0);
  }, [threshold, isRefreshing, onRefresh]);

  const showIndicator = pullDistance > 10 || isRefreshing;
  const progress = Math.min(pullDistance / threshold, 1);
  const isTriggered = progress >= 1;

  return (
    <div
      ref={containerRef}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      className={`relative ${className}`}
    >
      {/* Pull indicator */}
      {showIndicator && (
        <motion.div
          className="absolute left-1/2 -translate-x-1/2 z-20 flex items-center justify-center"
          style={{ top: Math.max(pullDistance - 40, 4) }}
          initial={{ opacity: 0, scale: 0.5 }}
          animate={{
            opacity: progress > 0.2 ? 1 : progress * 5,
            scale: isTriggered || isRefreshing ? 1 : 0.5 + progress * 0.5,
          }}
        >
          <div className={`w-9 h-9 rounded-full bg-solid shadow-[var(--elev-sm)] border border-line-strong flex items-center justify-center ${isRefreshing ? 'ptr-spinner' : ''}`}>
            <Icon
              name={isRefreshing ? 'refresh' : isTriggered ? 'check' : 'arrow_downward'}
              style={!isRefreshing && !isTriggered ? { transform: `rotate(${Math.min(progress * 180, 180)}deg)` } : undefined}
              className={`text-base transition-transform ${isTriggered ? 'text-money-in' : 'text-primary'}`}
            />
          </div>
        </motion.div>
      )}

      {/* Content with pull offset */}
      <div
        className="motion-reduce:transition-none"
        style={{
          transform: pullDistance > 0 ? `translateY(${pullDistance}px)` : undefined,
          transition: isPulling.current ? 'none' : 'transform 0.3s ease-out',
        }}
      >
        {children}
      </div>
    </div>
  );
};

export default PullToRefresh;
