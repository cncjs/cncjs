import PropTypes from 'prop-types';
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';

const OVERSCAN_COUNT = 3;

/**
 * Minimal vertical windowed list for fixed-height rows (replacement for react-tiny-virtual-list).
 * Only the rows inside the viewport (plus a small overscan) are mounted; `scrollToIndex` aligns that row
 * with the top of the viewport whenever the index changes.
 */
const VirtualList = ({
  width,
  height,
  style,
  itemCount,
  itemSize,
  renderItem,
  scrollToIndex,
  overscanCount = OVERSCAN_COUNT
}) => {
  const rootRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const totalSize = itemCount * itemSize;

  const handleScroll = useCallback((event) => {
    if (event.target === rootRef.current) {
      setScrollTop(rootRef.current.scrollTop);
    }
  }, []);

  // Scroll to the requested row when the index (or the viewport height) changes
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof scrollToIndex !== 'number' || itemCount <= 0) {
      return;
    }
    const index = Math.max(0, Math.min(scrollToIndex, itemCount - 1));
    const offset = Math.max(0, Math.min(index * itemSize, totalSize - height));
    root.scrollTop = offset;
    setScrollTop(offset);
  }, [scrollToIndex, itemCount, itemSize, height, totalSize]);

  const start = Math.max(0, Math.floor(scrollTop / itemSize) - overscanCount);
  const stop = Math.min(itemCount - 1, Math.ceil((scrollTop + height) / itemSize) - 1 + overscanCount);

  const items = [];
  for (let index = start; index <= stop; index++) {
    items.push(renderItem({
      index,
      style: {
        position: 'absolute',
        top: index * itemSize,
        left: 0,
        width: '100%',
        height: itemSize
      }
    }));
  }

  return (
    <div
      ref={rootRef}
      style={{
        overflow: 'auto',
        willChange: 'transform',
        WebkitOverflowScrolling: 'touch',
        ...style,
        width,
        height
      }}
      onScroll={handleScroll}
    >
      <div style={{ position: 'relative', width: '100%', height: totalSize }}>
        {items}
      </div>
    </div>
  );
};

VirtualList.propTypes = {
  width: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  height: PropTypes.number.isRequired,
  style: PropTypes.object,
  itemCount: PropTypes.number.isRequired,
  itemSize: PropTypes.number.isRequired,
  renderItem: PropTypes.func.isRequired,
  scrollToIndex: PropTypes.number,
  overscanCount: PropTypes.number
};

export default VirtualList;
