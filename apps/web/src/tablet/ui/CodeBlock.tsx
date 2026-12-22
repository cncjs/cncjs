import React from 'react';
import classNames from '../lib/cx';
import styles from './CodeBlock.styl';

export interface CodeBlockProps {
  /** Source text; one numbered row per line. Trailing whitespace is dropped, empty text renders no rows. */
  code: string;
  /** Scroll height limit (CSS length). Default 40vh. */
  maxHeight?: string;
  className?: string;
  'data-testid'?: string;
}

/** Read-only numbered code block (G-code): sunk plate, mono font, selectable text, line numbers via CSS counter (not selectable). */
const CodeBlock = ({ code, maxHeight, className, 'data-testid': testId }: CodeBlockProps) => {
  const lines = code === '' ? [] : code.replace(/\s+$/, '').split(/\r?\n/);
  return (
    <pre className={classNames(styles.block, className)} style={maxHeight ? { maxHeight } : undefined} data-testid={testId}>
      {lines.map((line, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <span key={i} className={styles.line}>{line}</span>
      ))}
    </pre>
  );
};

export default CodeBlock;
