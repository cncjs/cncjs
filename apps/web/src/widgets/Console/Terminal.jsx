import cx from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import log from 'app/lib/log';
import styles from './index.styl';
import { DEFAULT_FONT_STACK, DEFAULT_FONT_SIZE, DEFAULT_BACKGROUND, DEFAULT_TEXT_COLOR, TERMINAL_COLS_MAX, TERMINAL_COLS_MIN, TERMINAL_ROWS_MAX, TERMINAL_ROWS_MIN } from './constants';
import { buildTerminalTheme } from './terminal-theme';

const isAuto = (value) => !value || value === 'auto';
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// An output-only log. Commands are typed into the command input field (see CommandInput), never into the terminal.
class TerminalWrapper extends PureComponent {
    static propTypes = {
      fontSize: PropTypes.number,
      cols: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
      rows: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
      scrollback: PropTypes.number,
      tabStopWidth: PropTypes.number,
      background: PropTypes.string,
      textColor: PropTypes.string,
      // Called when the terminal is clicked without selecting text
      onActivate: PropTypes.func
    };

    static defaultProps = {
      fontSize: DEFAULT_FONT_SIZE,
      cols: 'auto',
      rows: 'auto',
      scrollback: 1000,
      tabStopWidth: 4,
      background: DEFAULT_BACKGROUND,
      textColor: DEFAULT_TEXT_COLOR,
      onActivate: () => {}
    };

    // Shown in front of the commands that are echoed to the terminal
    prompt = '> ';

    container = null;
    term = null;
    fitAddon = null;
    resizeObserver = null;
    resizeFrame = null;
    // Whether the last row already holds output: the next line starts on a new row. Without it the next line
    // replaces the empty row the cursor is on, so there is never an empty row below the output.
    hasOutputRow = false;

    getTheme(props = this.props) {
      return buildTerminalTheme(props.background, props.textColor);
    }

    componentDidMount() {
      const { fontSize, scrollback, tabStopWidth } = this.props;
      const theme = this.getTheme();

      this.term = new Terminal({
        // Output only: no key input, no cursor
        disableStdin: true,
        cursorBlink: false,
        cursorInactiveStyle: 'none',
        scrollback,
        tabStopWidth,
        fontFamily: DEFAULT_FONT_STACK,
        fontSize,
        lineHeight: 1.2,
        letterSpacing: 1,
        theme
      });
      this.fitAddon = new FitAddon();
      this.term.loadAddon(this.fitAddon);
      this.term.onResize(({ cols, rows }) => {
        log.debug(`Resizing the terminal to ${rows} rows and ${cols} cols`);
      });

      this.term.open(this.container);
      // Hide the cursor
      this.term.write('\x1b[?25l');
      this.applyBackground(theme.background);
      this.resize();

      if (typeof ResizeObserver !== 'undefined') {
        // Follows the widget: it also fires when the widget is shown again after it was collapsed
        this.resizeObserver = new ResizeObserver(() => this.scheduleResize());
        this.resizeObserver.observe(this.container);
      }
    }

    componentWillUnmount() {
      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        this.resizeObserver = null;
      }
      if (this.resizeFrame) {
        window.cancelAnimationFrame(this.resizeFrame);
        this.resizeFrame = null;
      }
      if (this.term) {
        this.term.dispose();
        this.term = null;
        this.fitAddon = null;
      }
    }

    componentDidUpdate(prevProps) {
      const { term } = this;
      if (!term) {
        return;
      }
      const { scrollback, tabStopWidth, fontSize, background, textColor } = this.props;

      if (scrollback !== prevProps.scrollback) {
        term.options.scrollback = scrollback;
      }
      if (tabStopWidth !== prevProps.tabStopWidth) {
        term.options.tabStopWidth = tabStopWidth;
      }
      if (fontSize !== prevProps.fontSize) {
        term.options.fontSize = fontSize;
      }
      if (background !== prevProps.background || textColor !== prevProps.textColor) {
        const theme = this.getTheme();
        term.options.theme = theme;
        this.applyBackground(theme.background);
      }
      if (fontSize !== prevProps.fontSize || this.props.cols !== prevProps.cols || this.props.rows !== prevProps.rows) {
        this.resize();
      }
    }

    applyBackground(color) {
      if (this.container) {
        this.container.style.backgroundColor = color;
      }
    }

    isVisible() {
      return !!this.container && this.container.offsetWidth > 0 && this.container.offsetHeight > 0;
    }

    scheduleResize() {
      if (this.resizeFrame) {
        return;
      }
      // Resize after the observer callback returns: resizing inside it causes "ResizeObserver loop" errors
      this.resizeFrame = window.requestAnimationFrame(() => {
        this.resizeFrame = null;
        this.resize();
      });
    }

    // The size is given in columns and rows, or 'auto' to fill the container
    resize(cols = this.props.cols, rows = this.props.rows) {
      const { term } = this;
      if (!term || !term.element || !this.isVisible()) {
        return;
      }
      const proposed = this.fitAddon.proposeDimensions();
      const nextCols = isAuto(cols)
        ? clamp((proposed && proposed.cols) || term.cols, TERMINAL_COLS_MIN, TERMINAL_COLS_MAX)
        : clamp(Number(cols), TERMINAL_COLS_MIN, TERMINAL_COLS_MAX);
      const nextRows = isAuto(rows)
        ? clamp((proposed && proposed.rows) || term.rows, 1, TERMINAL_ROWS_MAX)
        : clamp(Number(rows), TERMINAL_ROWS_MIN, TERMINAL_ROWS_MAX);

      if (nextCols !== term.cols || nextRows !== term.rows) {
        term.resize(nextCols, nextRows);
      }
    }

    clear() {
      if (!this.term) {
        return;
      }
      // Queued behind pending output: erase the screen and the scrollback, then home the cursor
      this.term.write('\x1b[2J\x1b[3J\x1b[H');
      this.hasOutputRow = false;
    }

    selectAll() {
      this.term && this.term.selectAll();
    }

    clearSelection() {
      this.term && this.term.clearSelection();
    }

    hasSelection() {
      return !!this.term && this.term.hasSelection();
    }

    write(data) {
      this.term && this.term.write(data);
    }

    // Writes a line. A line starts a new row instead of ending with one, so there is no empty row below the output.
    writeln(data) {
      if (!this.term) {
        return;
      }
      this.term.write(`${this.hasOutputRow ? '\r\n' : '\x1b[2K\r'}${data}`);
      this.hasOutputRow = true;
    }

    handleMouseUp = () => {
      // Selecting text must not take the focus away
      if (!this.hasSelection()) {
        this.props.onActivate();
      }
    };

    render() {
      const { className, style } = this.props;

      return (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-static-element-interactions
        <div
          role="log"
          aria-live="polite"
          aria-label="Console output"
          ref={node => {
            this.container = node;
          }}
          className={cx(className, styles.terminalContainer)}
          style={style}
          onMouseUp={this.handleMouseUp}
        />
      );
    }
}

export default TerminalWrapper;
