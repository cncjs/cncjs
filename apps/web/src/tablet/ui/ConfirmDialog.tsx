import React from 'react';
import i18n from 'app/lib/i18n';
import Sheet from './Sheet';
import TouchButton from './TouchButton';
import styles from './ConfirmDialog.styl';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** `danger` styles the confirm button as destructive. */
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
  'data-testid'?: string;
}

/**
 * Confirmation for destructive, non-emergency actions (e.g. unload a file, discard a macro edit).
 * Never use it in front of Feed Hold, Reset or jog cancel: stopping must always be one tap.
 */
const ConfirmDialog = (props: ConfirmDialogProps) => {
  const testId = props['data-testid'] || 'tablet-confirm';
  return (
    <Sheet
      open={props.open}
      title={props.title}
      placement="center"
      hideClose
      onClose={props.onCancel}
      data-testid={testId}
      footer={(
        <>
          <TouchButton
            size="lg" fullWidth data-testid={`${testId}-cancel`}
            onClick={props.onCancel}
          >
            {props.cancelLabel || i18n._('Cancel')}
          </TouchButton>
          <TouchButton
            size="lg"
            fullWidth
            variant={props.tone === 'danger' ? 'danger' : 'primary'}
            data-testid={`${testId}-confirm`}
            onClick={props.onConfirm}
          >
            {props.confirmLabel}
          </TouchButton>
        </>
      )}
    >
      <p className={styles.message}>{props.message}</p>
    </Sheet>
  );
};

export default ConfirmDialog;
