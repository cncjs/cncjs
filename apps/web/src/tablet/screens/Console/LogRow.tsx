import React from 'react';
import classNames from '../../lib/cx';
import type { LogLine } from './logModel';
import styles from './index.styl';

const PREFIX: Record<LogLine['kind'], string> = {
  sent: '> ',
  ok: '',
  recv: '',
  error: '',
  alarm: '',
  info: '',
  system: '# ',
};

class LogRow extends React.PureComponent<{ line: LogLine }> {
  render() {
    const { line } = this.props;
    return (
      <div className={classNames(styles.line, styles[`kind-${line.kind}`])} data-kind={line.kind}>
        {PREFIX[line.kind] && <span className={styles.prefix}>{PREFIX[line.kind]}</span>}{line.text}
      </div>
    );
  }
}

export default LogRow;
