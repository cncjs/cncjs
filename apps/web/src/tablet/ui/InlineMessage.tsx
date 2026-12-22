import React from 'react';
import classNames from '../lib/cx';
import Icon, { type IconName } from './Icon';
import type { MessageTone } from './toastStore';
import styles from './InlineMessage.styl';

export interface InlineMessageProps {
  tone?: MessageTone;
  /** Bold first line. */
  title?: string;
  children?: React.ReactNode;
  /** Right-aligned actions (TouchButtons). */
  actions?: React.ReactNode;
  className?: string;
  'data-testid'?: string;
}

const ICONS: Record<MessageTone, IconName> = {
  info: 'alert',
  ok: 'check',
  warn: 'alert',
  danger: 'alert',
};

/** In-flow message block (errors next to the control that caused them, empty states, "not connected"). */
const InlineMessage = ({ tone = 'info', title, children, actions, className, ...rest }: InlineMessageProps) => (
  <div
    className={classNames(styles.message, styles[tone], className)}
    role={tone === 'danger' ? 'alert' : 'status'}
    data-testid={rest['data-testid']}
  >
    <Icon name={ICONS[tone]} size={28} className={styles.icon} />
    <div className={styles.text}>
      {title && <div className={styles.title}>{title}</div>}
      {children && <div>{children}</div>}
    </div>
    {actions && <div className={styles.actions}>{actions}</div>}
  </div>
);

export default InlineMessage;
