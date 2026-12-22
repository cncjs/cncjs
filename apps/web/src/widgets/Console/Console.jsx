import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import i18n from 'app/lib/i18n';
import CommandInput from './CommandInput';
import Terminal from './Terminal';
import styles from './index.styl';

class Console extends PureComponent {
    static propTypes = {
      state: PropTypes.object,
      actions: PropTypes.object
    };

    terminal = null;

    commandInput = null;

    // Typing goes to the command input field, so clicking the terminal focuses it
    focusCommandInput = () => {
      this.commandInput && this.commandInput.focus();
    };

    render() {
      const { state, actions } = this.props;
      const { port } = state;

      if (!port) {
        return (
          <div className={styles.noSerialConnection}>
            {i18n._('No serial connection')}
          </div>
        );
      }

      return (
        <div className={styles.console}>
          <Terminal
            ref={node => {
              if (node) {
                this.terminal = node;
              }
            }}
            fontSize={state.terminal.fontSize}
            cols={state.terminal.cols}
            rows={state.terminal.rows}
            scrollback={state.terminal.scrollback}
            tabStopWidth={state.terminal.tabStopWidth}
            background={state.terminal.background}
            textColor={state.terminal.textColor}
            onActivate={this.focusCommandInput}
          />
          <CommandInput
            ref={node => {
              if (node) {
                this.commandInput = node;
              }
            }}
            onSend={actions.sendCommand}
          />
        </div>
      );
    }
}

export default Console;
