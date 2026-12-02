import { Box, Dropdown, DropdownButton, Flex } from '@tonic-ui/react';
import React, { useEffect, useRef, useState } from 'react';
import i18n from '@app/lib/i18n';

/**
 * @param {{opacity: number, onChange: (opacity: number) => void}} props
 */
function HeightmapControl({ opacity, onChange }) {
  const [open, setOpen] = useState(false);
  const slider = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const handleCanvasPointerDown = (event) => {
      // TrackballControls stops canvas mousedown before the popover can lose focus.
      const canvas = event.target;
      if (canvas.tagName === 'CANVAS' && trigger.current?.closest('[role="region"]')?.contains(canvas)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleCanvasPointerDown, true);
    return () => document.removeEventListener('mousedown', handleCanvasPointerDown, true);
  }, [open]);

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => slider.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open]);

  const handleKeyDown = (event) => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.querySelector('button')?.focus();
    }
  };

  const handleOpacityChange = (event) => {
    onChange(event.currentTarget.valueAsNumber);
  };

  return (
    <Box ref={trigger} marginLeft="auto">
      <Dropdown
        isOpen={open}
        onClose={() => setOpen(false)}
        onOpen={() => setOpen(true)}
        placement="bottom-end"
        portalled
        closeOnSelect={false}
        slotProps={{ content: { width: '256px', maxWidth: 'calc(100vw - 20px)', padding: '12px 14px', onKeyDownCapture: handleKeyDown } }}
        renderToggle={() => (
          <DropdownButton>
            {i18n._('Heightmap opacity: {{opacity}}%', { opacity })}
          </DropdownButton>
        )}
        renderContent={() => (
          <Box>
            <Flex justifyContent="space-between" columnGap="16px">
              <span>{i18n._('Heightmap opacity')}</span>
              <span>{opacity}%</span>
            </Flex>
            <Box
              as="input"
              display="block"
              width="100%"
              margin="7px 0"
              type="range"
              aria-label={i18n._('Heightmap opacity')}
              ref={slider}
              min={0}
              max={100}
              step={5}
              value={opacity}
              onChange={handleOpacityChange}
              onKeyDown={event => event.stopPropagation()}
            />
            <Box
              as="p"
              margin="0"
              color="text.secondary"
              fontSize="12px"
            >
              {i18n._('Lower the opacity to see the toolpath more clearly. The Z-offset labels remain visible.')}
            </Box>
          </Box>
        )}
      />
    </Box>
  );
}

export default HeightmapControl;
