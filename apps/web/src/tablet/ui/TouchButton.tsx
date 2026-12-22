import React from 'react';
import classNames from '../lib/cx';
import Icon, { type IconName } from './Icon';
import styles from './TouchButton.styl';

export type TouchButtonVariant = 'primary' | 'secondary' | 'danger' | 'warn' | 'ghost';
/** md: 56 px high, lg: 72 px, xl: 96 px. There is no size below 48 px on purpose. */
export type TouchButtonSize = 'md' | 'lg' | 'xl';

export interface TouchButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: TouchButtonVariant;
  size?: TouchButtonSize;
  icon?: IconName;
  /** Stack icon above the label (tab-bar and keypad style). */
  stacked?: boolean;
  fullWidth?: boolean;
  /** Preset chip: momentary mono-spaced key for step/preset values (jog steps, override -10/-1/+1/+10). `primary` makes the accent chip (e.g. 100 %). */
  chip?: boolean;
  /** Toggle buttons: renders the "on" look and sets aria-pressed. */
  pressed?: boolean;
  'data-testid'?: string;
}

interface TouchButtonState {
  active: boolean;
}

/**
 * The tablet's button. Disabled uses `aria-disabled` plus a guard in the click handler instead of the
 * `disabled` attribute, so it stays focusable/inspectable for assistive tech but never fires.
 * The pressed look comes from pointer events (not :hover), which works the same for finger, pen and mouse.
 */
class TouchButton extends React.PureComponent<TouchButtonProps, TouchButtonState> {
  state: TouchButtonState = { active: false };

  private setActive = (active: boolean) => {
    if (this.state.active !== active) {
      this.setState({ active });
    }
  };

  private handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    this.setActive(true);
    this.props.onPointerDown?.(event);
  };

  private handlePointerEnd = (event: React.PointerEvent<HTMLButtonElement>) => {
    this.setActive(false);
    if (event.type === 'pointerup') {
      this.props.onPointerUp?.(event);
    } else if (event.type === 'pointercancel') {
      this.props.onPointerCancel?.(event);
    } else {
      this.props.onPointerLeave?.(event);
    }
  };

  private handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (this.props.disabled) {
      event.preventDefault();
      return;
    }
    this.props.onClick?.(event);
  };

  render() {
    /* eslint-disable @typescript-eslint/no-unused-vars */
    const {
      variant = 'secondary',
      size = 'md',
      icon,
      stacked,
      chip,
      fullWidth,
      pressed,
      disabled,
      className,
      children,
      onClick, onPointerDown, onPointerUp, onPointerCancel, onPointerLeave, // handled above
      ...rest
    } = this.props;
    /* eslint-enable @typescript-eslint/no-unused-vars */
    const { active } = this.state;

    return (
      <button
        {...rest}
        type="button"
        className={classNames(
          styles.button,
          styles[variant],
          styles[size],
          {
            [styles.stacked]: stacked,
            [styles.chip]: chip,
            [styles.full]: fullWidth,
            [styles.on]: pressed,
            [styles.active]: active && !disabled,
          },
          className,
        )}
        aria-disabled={disabled || undefined}
        aria-pressed={pressed === undefined ? undefined : pressed}
        onClick={this.handleClick}
        onPointerDown={this.handlePointerDown}
        onPointerUp={this.handlePointerEnd}
        onPointerCancel={this.handlePointerEnd}
        onPointerLeave={this.handlePointerEnd}
      >
        {icon && <Icon name={icon} size={size === 'md' ? 24 : 32} className={styles.icon} />}
        {children !== undefined && children !== null && <span className={styles.label}>{children}</span>}
      </button>
    );
  }
}

export default TouchButton;
