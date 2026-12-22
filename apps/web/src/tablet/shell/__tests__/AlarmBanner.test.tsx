/* eslint-env jest */
import React from 'react';
// @ts-expect-error react-dom has no type declarations in this repo (i18n is not initialized in jest: no text assertions)
import { renderToStaticMarkup } from 'react-dom/server';
import { createInitialMachineState, reduceMachineEvent } from '@cncjs-next/shared/machine';
import AlarmBanner from '../AlarmBanner';
import { mapMachineToShell } from '../TabletShell';

describe('AlarmBanner: controller not responding (B17.4)', () => {
  it('shows the message and a Reconnect button', () => {
    const html = renderToStaticMarkup(
      <AlarmBanner kind="unresponsive" canHome={false} onUnlock={() => {}} onHome={() => {}} onReconnect={() => {}} />,
    );
    expect(html).toContain('data-testid="tablet-shell-unresponsive-banner"');
    expect(html).toContain('data-testid="tablet-shell-reconnect"');
    expect(html).not.toContain('tablet-shell-unlock');
  });

  it('the shell reads the flag from the machine state', () => {
    const open = reduceMachineEvent(createInitialMachineState(), 'serialport:open', { port: '/dev/ttyX', controllerType: 'Grbl' });
    expect(mapMachineToShell(open).responding).toBe(true);
    const stuck = reduceMachineEvent(open, 'controller:health', { responding: false, reason: 'no-status', since: 1 });
    expect(mapMachineToShell(stuck).responding).toBe(false);
    const back = reduceMachineEvent(stuck, 'controller:health', { responding: true, reason: null, since: null });
    expect(mapMachineToShell(back).responding).toBe(true);
    // A closed port starts from scratch
    expect(mapMachineToShell(reduceMachineEvent(stuck, 'serialport:close')).responding).toBe(true);
  });
});
