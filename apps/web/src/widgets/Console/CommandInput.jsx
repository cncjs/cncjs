import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import i18n from 'app/lib/i18n';
import History from './History';
import styles from './index.styl';

// The single-line field for sending commands: the console terminal only shows output. Up and down recall the
// commands sent before.
class CommandInput extends PureComponent {
    static propTypes = {
      onSend: PropTypes.func.isRequired
    };

    state = {
      value: ''
    };

    history = new History(1000);

    // The text that was typed before the history was entered, shown again when going past the newest entry
    draft = '';

    // Whether an entry of the history is shown
    recalling = false;

    input = null;

    focus() {
      this.input && this.input.focus();
    }

    handleChange = (event) => {
      this.recalling = false;
      this.setState({ value: event.target.value });
    };

    handleKeyDown = (event) => {
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        this.recall(-1);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        this.recall(1);
      }
    };

    // direction: -1 for the previous command, 1 for the next one
    recall(direction) {
      const { history } = this;
      let command;

      if (direction < 0) {
        if (!this.recalling) {
          if (history.history.length === 0) {
            return;
          }
          this.draft = this.state.value;
          history.resetIndex();
          this.recalling = true;
          command = history.current();
        } else {
          command = history.back() || history.current();
        }
      } else {
        if (!this.recalling) {
          return;
        }
        command = history.forward();
        if (command === undefined) {
          // Past the newest entry: back to what was typed
          this.recalling = false;
          command = this.draft;
        }
      }

      this.setState({ value: command || '' });
    }

    handleSubmit = (event) => {
      event.preventDefault();
      const command = this.state.value.trim();
      if (!command) {
        return;
      }
      this.history.push(command);
      this.history.resetIndex();
      this.recalling = false;
      this.draft = '';
      this.props.onSend(command);
      this.setState({ value: '' });
    };

    render() {
      const { value } = this.state;

      return (
        <form className={styles.commandInput} onSubmit={this.handleSubmit}>
          <input
            ref={node => {
              this.input = node;
            }}
            type="text"
            className="form-control"
            data-testid="console-input"
            value={value}
            onChange={this.handleChange}
            onKeyDown={this.handleKeyDown}
            placeholder={i18n._('Enter a command')}
            aria-label={i18n._('Command')}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="send"
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!value.trim()}
          >
            {i18n._('Send')}
          </button>
        </form>
      );
    }
}

export default CommandInput;
