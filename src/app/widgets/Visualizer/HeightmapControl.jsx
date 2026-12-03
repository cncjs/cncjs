import { Box, Flex, Menu, MenuButton, MenuContent } from '@tonic-ui/react';
import React, { useEffect, useRef, useState } from 'react';
import i18n from '@app/lib/i18n';
import useWidgetConfig from '@app/widgets/shared/useWidgetConfig';

function HeightmapControl() {
  const config = useWidgetConfig();
  const opacity = config.get('probe.heightmapOpacity', 50);
  const [open, setOpen] = useState(false);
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

  const handleOpacityChange = (event) => {
    config.set('probe.heightmapOpacity', event.currentTarget.valueAsNumber);
  };

  return (
    <Box ref={trigger} marginLeft="auto">
      <Menu
        isOpen={open}
        onClose={() => setOpen(false)}
        onOpen={() => setOpen(true)}
        placement="bottom-end"
        portalled
      >
        <MenuButton variant="secondary">
          {i18n._('Heightmap opacity: {{opacity}}%', { opacity })}
        </MenuButton>
        <MenuContent
          onKeyDownCapture={event => {
            if (event.key === 'Tab') {
              event.stopPropagation();
            }
          }}
          backgroundColor="background.highest"
          boxShadow="high"
          width="256px"
          maxWidth="calc(100vw - 20px)"
          padding="12px 14px"
        >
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
              min={0}
              max={100}
              step={5}
              value={opacity}
              onChange={handleOpacityChange}
              onKeyDown={event => {
                if (event.key !== 'Escape') {
                  event.stopPropagation();
                }
              }}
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
        </MenuContent>
      </Menu>
    </Box>
  );
}

export default HeightmapControl;
