import React from 'react';
import { HoldController } from './HoldController';
import type { HoldEndReason } from './holdMachine';
import { beginActivity } from '../lib/keepAwake';
import TouchButton, { type TouchButtonProps } from './TouchButton';
import styles from './HoldButton.styl';

export interface HoldButtonProps extends Omit<TouchButtonProps, 'onClick' | 'pressed'> {
  /** Fires exactly once when a hold begins. */
  onHoldStart?: () => void;
  /**
   * Fires exactly once for every `onHoldStart`, however the hold ends: release, pointer cancel,
   * lost pointer capture, window blur, page hidden, the button becoming disabled, or unmount.
   * A hold-to-jog handler must stop motion here and nowhere else.
   */
  onHoldEnd?: (reason: HoldEndReason) => void;
  /** Called every `repeatMs` while held (after the first press). Off when `repeatMs` is not set. */
  onHoldRepeat?: () => void;
  repeatMs?: number;
}

/**
 * Press-and-hold button on pointer events with pointer capture. The logic lives in
 * `holdMachine.ts` / `HoldController.ts` (unit tested); this component only forwards DOM events.
 * Besides the captured pointer it listens on `window` for pointerup/pointercancel/blur and on
 * `document` for visibilitychange, so a lost finger can never leave the hold running.
 */
class HoldButton extends React.Component<HoldButtonProps> {
  private controller: HoldController;

  constructor(props: HoldButtonProps) {
    super(props);
    this.controller = new HoldController(this.callbacks(), { repeatMs: props.repeatMs });
  }

  componentDidMount() {
    window.addEventListener('pointerup', this.handleWindowPointerUp, true);
    window.addEventListener('pointercancel', this.handleWindowPointerCancel, true);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('pagehide', this.handleHidden);
    document.addEventListener('visibilitychange', this.handleVisibility);
  }

  componentDidUpdate() {
    this.controller.update(this.callbacks(), { repeatMs: this.props.repeatMs });
    if (this.props.disabled) {
      this.controller.dispatch({ type: 'disabled' });
    }
  }

  componentWillUnmount() {
    window.removeEventListener('pointerup', this.handleWindowPointerUp, true);
    window.removeEventListener('pointercancel', this.handleWindowPointerCancel, true);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('pagehide', this.handleHidden);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.controller.dispatch({ type: 'unmount' });
  }

  private endActivity: (() => void) | null = null;

  private callbacks() {
    return {
      onHoldStart: () => {
        // Screen stays on while a key is held; the shell also swallows Android's back gesture meanwhile.
        this.endActivity?.();
        this.endActivity = beginActivity('hold');
        this.props.onHoldStart?.();
      },
      onHoldEnd: (reason: HoldEndReason) => {
        this.endActivity?.();
        this.endActivity = null;
        this.props.onHoldEnd?.(reason);
      },
      onHoldRepeat: () => this.props.onHoldRepeat?.(),
    };
  }

  private handleWindowPointerUp = (event: PointerEvent) => {
    this.controller.dispatch({ type: 'up', source: event.pointerId });
  };

  private handleWindowPointerCancel = (event: PointerEvent) => {
    this.controller.dispatch({ type: 'cancel', source: event.pointerId });
  };

  private handleWindowBlur = () => {
    this.controller.dispatch({ type: 'blur' });
  };

  private handleHidden = () => {
    this.controller.dispatch({ type: 'hidden' });
  };

  private handleVisibility = () => {
    if (document.hidden) {
      this.handleHidden();
    }
  };

  private handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (this.props.disabled) {
      return;
    }
    // Primary button only: no right-click or middle-click jogging.
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture is best effort; the window listeners above cover the release.
    }
    this.controller.dispatch({ type: 'down', source: event.pointerId });
    this.props.onPointerDown?.(event);
  };

  private handlePointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    this.controller.dispatch({ type: 'up', source: event.pointerId });
    this.props.onPointerUp?.(event);
  };

  private handlePointerCancel = (event: React.PointerEvent<HTMLButtonElement>) => {
    this.controller.dispatch({ type: 'cancel', source: event.pointerId });
    this.props.onPointerCancel?.(event);
  };

  private handleLostCapture = (event: React.PointerEvent<HTMLButtonElement>) => {
    this.controller.dispatch({ type: 'lost-capture', source: event.pointerId });
    this.props.onLostPointerCapture?.(event);
  };

  private handleBlur = (event: React.FocusEvent<HTMLButtonElement>) => {
    this.controller.dispatch({ type: 'blur' });
    this.props.onBlur?.(event);
  };

  private isHoldKey = (event: React.KeyboardEvent) => event.key === ' ' || event.key === 'Enter';

  private handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (this.isHoldKey(event)) {
      event.preventDefault();
      if (!event.repeat && !this.props.disabled) {
        this.controller.dispatch({ type: 'down', source: 'key' });
      }
    }
    this.props.onKeyDown?.(event);
  };

  private handleKeyUp = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (this.isHoldKey(event)) {
      event.preventDefault();
      this.controller.dispatch({ type: 'up', source: 'key' });
    }
    this.props.onKeyUp?.(event);
  };

  private handleContextMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    // A long press must not open the iOS/Android context menu in the middle of a jog.
    event.preventDefault();
  };

  render() {
    // Omit-by-destructuring: these four are consumed by the controller and must not reach the DOM.
    /* eslint-disable @typescript-eslint/no-unused-vars */
    const {
      onHoldStart, onHoldEnd, onHoldRepeat, repeatMs,
      className,
      ...rest
    } = this.props;
    /* eslint-enable @typescript-eslint/no-unused-vars */
    return (
      <TouchButton
        {...rest}
        className={[styles.hold, className].filter(Boolean).join(' ')}
        onPointerDown={this.handlePointerDown}
        onPointerUp={this.handlePointerUp}
        onPointerCancel={this.handlePointerCancel}
        onLostPointerCapture={this.handleLostCapture}
        onBlur={this.handleBlur}
        onKeyDown={this.handleKeyDown}
        onKeyUp={this.handleKeyUp}
        onContextMenu={this.handleContextMenu}
      />
    );
  }
}

export default HoldButton;
