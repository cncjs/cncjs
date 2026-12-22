import React from 'react';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import { typedController } from 'app/lib/controller';
import type { MachineState } from 'app/lib/machine';
import { TABLET_CONTROLLER } from '../../lib/stateTone';
import classNames from '../../lib/cx';
import { Card, ConfirmDialog, InlineMessage, Sheet, TouchButton, showToast } from '../../ui';
import type { ScreenProps } from '../types';
import { FAVOURITES_KEY, addFavourite, removeFavourite, type FavouriteError } from './favourites';
import { HISTORY_KEY, pushHistory, stepHistory } from './history';
import { consoleLog } from './logStore';
import {
  followReducer,
  initialFollow,
  isAtBottom,
  type FollowAction,
  type FollowState,
  type LogState,
} from './logModel';
import { loadStringList, saveStringList } from './persist';
import {
  QUICK_COMMANDS,
  canSendText,
  canUseQuickCommand,
  keyboardShift,
  programBlocksCommands,
  visibleQuickCommands,
  type MachineGate,
  type QuickCommand,
} from './quickCommands';
import LogRow from './LogRow';
import styles from './index.styl';

// Start collecting output as soon as the tablet UI is loaded: the screen itself mounts on its first visit.
consoleLog.start();

interface MachineProps extends MachineGate {
  workflowState: string;
}

type Props = ScreenProps & MachineProps;

interface State {
  log: LogState;
  follow: FollowState;
  value: string;
  /** Index into the history while recalling, null while editing the draft. */
  cursor: number | null;
  history: string[];
  favourites: string[];
  editFavourites: boolean;
  historyOpen: boolean;
  confirm: QuickCommand | null;
  shift: number;
}

const BUILTIN_COMMANDS = QUICK_COMMANDS.map((q) => q.command);

const hintLabel = (hint: QuickCommand['hint']): string => {
  switch (hint) {
  case 'unlock': return i18n._('Unlock');
  case 'home': return i18n._('Home');
  case 'status': return i18n._('Status');
  case 'settings': return i18n._('Settings');
  case 'offsets': return i18n._('Offsets');
  case 'parser': return i18n._('Parser');
  case 'build': return i18n._('Build info');
  case 'origin': return i18n._('Go to origin');
  default: return '';
  }
};

const favouriteError = (error: FavouriteError): string => {
  switch (error) {
  case 'empty': return i18n._('Type a command first');
  case 'too-long': return i18n._('That command is too long');
  case 'duplicate': return i18n._('Already a quick command');
  case 'full': return i18n._('Too many favourites, remove one first');
  default: return '';
  }
};

class ConsoleScreen extends React.Component<Props, State> {
  state: State = {
    log: consoleLog.getState(),
    follow: initialFollow,
    value: '',
    cursor: null,
    history: loadStringList(HISTORY_KEY),
    favourites: loadStringList(FAVOURITES_KEY),
    editFavourites: false,
    historyOpen: false,
    confirm: null,
    shift: 0,
  };

  private logRef = React.createRef<HTMLDivElement>();

  private inputRef = React.createRef<HTMLInputElement>();

  private composerRef = React.createRef<HTMLDivElement>();

  private draft = '';

  /** Output arrived while the screen was hidden: it is rendered when the tab becomes active. */
  private dirty = false;

  private unsubscribe: (() => void) | null = null;

  componentDidMount() {
    this.unsubscribe = consoleLog.subscribe(this.handleLog);
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (vv) {
      vv.addEventListener('resize', this.updateShift);
      vv.addEventListener('scroll', this.updateShift);
    }
    this.syncLog();
    this.scrollToBottom();
  }

  componentDidUpdate(prevProps: Props, prevState: State) {
    if (this.props.isActive && !prevProps.isActive) {
      if (this.dirty) {
        this.syncLog();
      }
      this.scrollToBottom();
    }
    if (this.state.log !== prevState.log && this.state.follow.following) {
      this.scrollToBottom();
    }
  }

  componentWillUnmount() {
    if (this.unsubscribe) {
      this.unsubscribe();
    }
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (vv) {
      vv.removeEventListener('resize', this.updateShift);
      vv.removeEventListener('scroll', this.updateShift);
    }
  }

  // --- log ---------------------------------------------------------------------------------

  private handleLog = () => {
    if (!this.props.isActive) {
      this.dirty = true;
      return;
    }
    this.syncLog();
  };

  private syncLog() {
    this.dirty = false;
    const next = consoleLog.getState();
    // Scroll events arrive a frame late: read the real position so a fresh line never yanks a view the user just scrolled up.
    const el = this.logRef.current;
    const scrolledUp = el !== null && !isAtBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    this.setState((prev) => {
      const state = scrolledUp && prev.follow.following
        ? { ...prev, follow: followReducer(prev.follow, { type: 'scroll', atBottom: false }) }
        : prev;
      if (next === state.log) {
        return state === prev ? null : { log: state.log, follow: state.follow };
      }
      const added = next.nextId - state.log.nextId;
      const action: FollowAction = added < 0 || next.lines.length === 0
        ? { type: 'clear' }
        : { type: 'lines', count: added };
      return { log: next, follow: followReducer(state.follow, action) };
    });
  }

  private scrollToBottom() {
    const el = this.logRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }

  private handleScroll = () => {
    const el = this.logRef.current;
    if (!el || !this.props.isActive) {
      return;
    }
    const atBottom = isAtBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    this.setState((state) => {
      const follow = followReducer(state.follow, { type: 'scroll', atBottom });
      return follow === state.follow ? null : { follow };
    });
  };

  private jumpToLatest = () => {
    this.setState((state) => ({ follow: followReducer(state.follow, { type: 'jump' }) }), () => this.scrollToBottom());
  };

  private clearLog = () => {
    consoleLog.clear();
    this.dirty = false;
    this.setState((state) => ({ log: consoleLog.getState(), follow: followReducer(state.follow, { type: 'clear' }) }));
  };

  // --- keyboard ----------------------------------------------------------------------------

  private updateShift = () => {
    const vv = window.visualViewport;
    const composer = this.composerRef.current;
    const focused = document.activeElement === this.inputRef.current;
    let shift = 0;
    if (vv && composer && focused) {
      // The composer is shifted by `this.state.shift` already: measure its natural position.
      const rect = composer.getBoundingClientRect();
      shift = keyboardShift(rect.bottom + this.state.shift, vv.offsetTop, vv.height);
    }
    if (shift !== this.state.shift) {
      this.setState({ shift });
    }
  };

  private handleFocus = () => {
    this.updateShift();
    // The keyboard animates in; the viewport events follow, this covers browsers that send none.
    setTimeout(this.updateShift, 300);
  };

  private handleBlur = () => {
    if (this.state.shift !== 0) {
      this.setState({ shift: 0 });
    }
  };

  // --- sending -----------------------------------------------------------------------------

  private gate(): MachineGate {
    const { isOpen, controllerType, activeState, workflowState, homingEnabled } = this.props;
    return { isOpen, controllerType, activeState, workflowState, homingEnabled };
  }

  /** Raw line, like the desktop console: the server serializes and guards it (rejected while a program runs). */
  private sendLine(command: string): boolean {
    const text = command.trim();
    if (!text || !canSendText(this.gate(), text)) {
      return false;
    }
    typedController.writeln(text);
    return true;
  }

  private submit = (event?: React.FormEvent) => {
    if (event) {
      event.preventDefault();
    }
    const text = this.state.value.trim();
    if (!this.sendLine(text)) {
      return;
    }
    this.draft = '';
    this.setState((state) => ({
      value: '',
      cursor: null,
      history: this.persistHistory(pushHistory(state.history, text)),
      follow: followReducer(state.follow, { type: 'jump' }),
    }), () => this.scrollToBottom());
  };

  private persistHistory(list: string[]): string[] {
    saveStringList(HISTORY_KEY, list);
    return list;
  }

  private sendQuick = (q: QuickCommand) => {
    if (!canUseQuickCommand(q, this.gate())) {
      return;
    }
    if (q.confirm) {
      this.setState({ confirm: q });
      return;
    }
    this.dispatchQuick(q.command);
  };

  private dispatchQuick(command: string) {
    if (this.sendLine(command)) {
      this.setState((state) => ({ follow: followReducer(state.follow, { type: 'jump' }) }), () => this.scrollToBottom());
    }
  }

  private confirmQuick = () => {
    const { confirm } = this.state;
    this.setState({ confirm: null });
    // Re-check at confirm time: the state may have changed while the dialog was open.
    if (confirm && canUseQuickCommand(confirm, this.gate())) {
      this.dispatchQuick(confirm.command);
    }
  };

  private sendFavourite = (command: string) => {
    this.dispatchQuick(command);
  };

  // --- history -----------------------------------------------------------------------------

  private recall(direction: -1 | 1) {
    const { history, cursor, value } = this.state;
    const next = stepHistory(history.length, cursor, direction);
    if (cursor === null && next !== null) {
      this.draft = value;
    }
    if (cursor === null && next === null) {
      return;
    }
    this.setState({ cursor: next, value: next === null ? this.draft : history[next] });
  }

  private recallOlder = () => this.recall(-1);

  private recallNewer = () => this.recall(1);

  private handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.recall(-1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.recall(1);
    }
  };

  private handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    this.setState({ value: event.target.value, cursor: null });
  };

  private openHistory = () => this.setState({ historyOpen: true });

  private closeHistory = () => this.setState({ historyOpen: false });

  private pickHistory = (command: string) => {
    this.setState({ historyOpen: false, value: command, cursor: null }, () => {
      if (this.inputRef.current) {
        this.inputRef.current.focus();
      }
    });
  };

  private clearHistory = () => {
    this.setState({ history: this.persistHistory([]), cursor: null });
  };

  // --- favourites --------------------------------------------------------------------------

  private saveFavourite = () => {
    const result = addFavourite(this.state.favourites, this.state.value, BUILTIN_COMMANDS);
    if (result.error) {
      showToast(favouriteError(result.error), 'warn');
      return;
    }
    saveStringList(FAVOURITES_KEY, result.list);
    this.setState({ favourites: result.list });
    showToast(i18n._('Saved as quick command'), 'ok');
  };

  private removeFavouriteItem = (command: string) => {
    const list = removeFavourite(this.state.favourites, command);
    saveStringList(FAVOURITES_KEY, list);
    this.setState({ favourites: list, editFavourites: list.length > 0 && this.state.editFavourites });
  };

  private toggleEditFavourites = () => this.setState((state) => ({ editFavourites: !state.editFavourites }));

  // --- render ------------------------------------------------------------------------------

  private renderChips() {
    const gate = this.gate();
    const { favourites, editFavourites } = this.state;
    return (
      <Card
        as="div" padding="sm" className={styles.chips}
        data-testid="tablet-console-chips"
      >
        <div className={styles.grid}>
          {visibleQuickCommands(this.props.homingEnabled).map((q) => (
            <TouchButton
              key={q.id}
              className={classNames(styles.chip, q.id === 'unlock' && styles.chipWarn, q.confirm && styles.chipConfirm)}
              disabled={!canUseQuickCommand(q, gate)}
              data-testid={`tablet-console-chip-${q.id}`}
              aria-label={`${q.command} ${hintLabel(q.hint)}`}
              onClick={() => this.sendQuick(q)}
            >
              <span className={styles.chipCommand}>{q.command}</span>
              <span className={styles.chipHint}>{hintLabel(q.hint)}</span>
            </TouchButton>
          ))}
        </div>
        {favourites.length > 0 && (
          <div className={styles.favourites}>
            {favourites.map((command, index) => (
              <span key={command} className={classNames(styles.favourite, editFavourites && styles.favouriteEditing)}>
                <TouchButton
                  className={styles.favouriteKey}
                  variant="ghost"
                  disabled={!canSendText(gate, command)}
                  data-testid={`tablet-console-favourite-${index}`}
                  onClick={() => this.sendFavourite(command)}
                >
                  <span className={styles.chipCommand}>{command}</span>
                </TouchButton>
                {editFavourites && (
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={i18n._('Remove {{- command}}', { command })}
                    data-testid={`tablet-console-favourite-remove-${index}`}
                    onClick={() => this.removeFavouriteItem(command)}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
            <TouchButton
              variant="ghost"
              className={styles.editKey}
              pressed={editFavourites}
              data-testid="tablet-console-favourites-edit"
              onClick={this.toggleEditFavourites}
            >
              {editFavourites ? i18n._('Done') : i18n._('Edit')}
            </TouchButton>
          </div>
        )}
      </Card>
    );
  }

  private renderLog() {
    const { log, follow } = this.state;
    return (
      <Card
        as="div" tone="sunk" padding="none"
        className={styles.logPane}
      >
        <div className={styles.logTools}>
          <span className={styles.logTitle}>{i18n._('Output')}</span>
          <TouchButton
            variant="ghost"
            data-testid="tablet-console-clear"
            disabled={log.lines.length === 0}
            onClick={this.clearLog}
          >
            {i18n._('Clear')}
          </TouchButton>
        </div>
        <div className={styles.logWrap}>
          <div
            ref={this.logRef}
            className={styles.log}
            data-selectable
            data-testid="tablet-console-log"
            data-following={follow.following}
            role="log"
            aria-label={i18n._('Console output')}
            onScroll={this.handleScroll}
          >
            {log.lines.length === 0 && <div className={styles.empty}>{i18n._('No output yet')}</div>}
            {log.lines.map((line) => <LogRow key={line.id} line={line} />)}
          </div>
          {!follow.following && (
            <TouchButton
              variant="primary"
              className={styles.jump}
              data-testid="tablet-console-jump"
              onClick={this.jumpToLatest}
            >
              {follow.unseen > 0
                ? i18n._('Jump to latest ({{- count}} new)', { count: follow.unseen })
                : i18n._('Jump to latest')}
            </TouchButton>
          )}
        </div>
      </Card>
    );
  }

  private renderComposer(disabled: boolean, blocked: boolean) {
    const { value, history, shift } = this.state;
    return (
      <div
        ref={this.composerRef}
        className={styles.composer}
        style={shift ? { transform: `translateY(-${shift}px)` } : undefined}
        data-testid="tablet-console-composer"
      >
        {!this.props.isOpen && (
          <InlineMessage tone="info" data-testid="tablet-console-offline">
            {i18n._('Not connected. Use the connection chip in the status bar.')}
          </InlineMessage>
        )}
        {this.props.isOpen && blocked && (
          <InlineMessage tone="warn" data-testid="tablet-console-blocked">
            {i18n._('Pause the job to send commands')}
          </InlineMessage>
        )}
        <Card as="div" padding="sm" className={styles.composerCard}>
          <form className={styles.form} onSubmit={this.submit}>
            <div className={styles.inputRow}>
              <input
                ref={this.inputRef}
                className={styles.input}
                type="text"
                inputMode="text"
                enterKeyHint="send"
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                value={value}
                disabled={disabled}
                placeholder={i18n._('Enter a command')}
                aria-label={i18n._('Command')}
                data-testid="tablet-console-input"
                onChange={this.handleChange}
                onKeyDown={this.handleKeyDown}
                onFocus={this.handleFocus}
                onBlur={this.handleBlur}
              />
              <TouchButton
                variant="primary"
                size="lg"
                className={styles.send}
                disabled={disabled || !value.trim() || !canSendText(this.gate(), value)}
                data-testid="tablet-console-send"
                onClick={() => this.submit()}
              >
                {i18n._('Send')}
              </TouchButton>
            </div>
            <div className={styles.actions}>
              <TouchButton
                aria-label={i18n._('Previous command')}
                data-testid="tablet-console-history-prev"
                disabled={disabled || history.length === 0}
                onClick={this.recallOlder}
              >
                ↑
              </TouchButton>
              <TouchButton
                aria-label={i18n._('Next command')}
                data-testid="tablet-console-history-next"
                disabled={disabled || this.state.cursor === null}
                onClick={this.recallNewer}
              >
                ↓
              </TouchButton>
              <TouchButton
                data-testid="tablet-console-history-open"
                disabled={history.length === 0}
                onClick={this.openHistory}
              >
                {i18n._('History')}
              </TouchButton>
              <TouchButton
                aria-label={i18n._('Save as quick command')}
                data-testid="tablet-console-favourite-add"
                disabled={!value.trim()}
                onClick={this.saveFavourite}
              >
                ★
              </TouchButton>
            </div>
          </form>
        </Card>
      </div>
    );
  }

  private renderHistory() {
    const { historyOpen, history } = this.state;
    return (
      <Sheet
        open={historyOpen}
        onClose={this.closeHistory}
        title={i18n._('Command history')}
        data-testid="tablet-console-history-sheet"
        footer={(
          <TouchButton
            variant="danger"
            disabled={history.length === 0}
            data-testid="tablet-console-history-clear"
            onClick={() => {
              this.clearHistory();
              this.closeHistory();
            }}
          >
            {i18n._('Clear history')}
          </TouchButton>
        )}
      >
        <ul className={styles.historyList}>
          {history.slice().reverse().map((command, index) => (
            <li key={command}>
              <TouchButton
                fullWidth
                className={styles.historyItem}
                data-testid={`tablet-console-history-item-${index}`}
                onClick={() => this.pickHistory(command)}
              >
                <span className={styles.chipCommand}>{command}</span>
              </TouchButton>
            </li>
          ))}
        </ul>
      </Sheet>
    );
  }

  render() {
    const { orientation, isOpen, controllerType, workflowState } = this.props;
    const blocked = isOpen && programBlocksCommands(workflowState);
    const disabled = !isOpen || controllerType !== TABLET_CONTROLLER || blocked;
    const { confirm } = this.state;

    return (
      <div
        className={classNames(styles.root, orientation === 'landscape' ? styles.landscape : styles.portrait)}
        data-testid="tablet-console-screen"
        data-orientation={orientation}
      >
        {this.renderLog()}
        <div className={styles.panel}>
          {this.renderChips()}
          {this.renderComposer(disabled, blocked)}
        </div>
        {this.renderHistory()}
        <ConfirmDialog
          open={confirm !== null}
          title={i18n._('Move to the origin?')}
          message={i18n._('Rapid move to X0 Y0 in work coordinates at full speed. Make sure the path is clear.')}
          confirmLabel={i18n._('Move')}
          cancelLabel={i18n._('Cancel')}
          tone="danger"
          data-testid="tablet-console-confirm"
          onConfirm={this.confirmQuick}
          onCancel={() => this.setState({ confirm: null })}
        />
      </div>
    );
  }
}

export const mapMachineToConsole = (machine: MachineState): MachineProps => ({
  isOpen: machine.connection.isOpen,
  controllerType: machine.connection.controllerType,
  activeState: machine.status ? machine.status.activeState : '',
  workflowState: machine.workflow.state,
  homingEnabled: machine.settings ? machine.settings.homingEnabled : null,
});

export default connectMachine(mapMachineToConsole)(ConsoleScreen) as unknown as React.ComponentType<ScreenProps>;
