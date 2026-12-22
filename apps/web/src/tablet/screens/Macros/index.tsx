import React from 'react';
import api from 'app/api';
import controller, { typedController } from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import { canClickMacro } from 'app/widgets/Macro/selectors';
import { tabletPrefs } from '../../lib/prefs';
import { AxisBadge, Card, CodeBlock, ConfirmDialog, InlineMessage, Sheet, TouchButton, showToast } from '../../ui';
import type { ScreenProps } from '../types';
import {
  type MacroRecord,
  type RunBlockReason,
  ackErrorMessage,
  firstLine,
  gridColumns,
  hasMotionWords,
  isMacroRunning,
  macroTraits,
  runAvailability,
} from './macroLogic';
import MacroEditor from './MacroEditor';
import styles from './index.styl';

/** Badges derived from the macro text: Motion (warn), the axes it moves (axis colors), Spindle. Nothing for a plain macro. */
const TraitBadges = ({ content, className }: { content: string; className?: string }) => {
  const traits = macroTraits(content);
  if (!traits.motion && !traits.spindle) {
    return null;
  }
  return (
    <span className={[styles.badges, className].filter(Boolean).join(' ')} data-testid="tablet-macros-badges">
      {traits.motion && <span className={`${styles.badge} ${styles.badgeMotion}`}>{i18n._('Motion')}</span>}
      {traits.axes.map((axis) => (
        <AxisBadge
          key={axis} axis={axis}
          size="sm" variant="chip"
        />
      ))}
      {traits.spindle && <span className={`${styles.badge} ${styles.badgeSpindle}`}>{i18n._('Spindle')}</span>}
    </span>
  );
};

/** A calm picture for the empty state: a stack of macro tiles with a start triangle. Inline SVG, colors from tokens via CSS. */
const EmptyArt = () => (
  <svg
    className={styles.art} viewBox="0 0 200 150" aria-hidden="true"
    focusable="false"
  >
    <rect
      strokeDasharray="6 6"
      className={styles.artBack} x="44" y="14"
      width="112" height="70" rx="16"
    />
    <rect
      className={styles.artMid} x="30" y="34"
      width="140" height="78" rx="18"
    />
    <rect
      className={styles.artFront} x="16" y="56"
      width="168" height="80" rx="20"
    />
    <rect
      className={styles.artLine} x="36" y="108"
      width="62" height="8" rx="4"
    />
    <rect
      className={styles.artLine} x="36" y="122"
      width="40" height="6" rx="3"
    />
    <circle
      className={styles.artPlay} cx="150" cy="96"
      r="20"
    />
    <path className={styles.artTriangle} d="M144 86 L144 106 L161 96 Z" />
  </svg>
);

interface MachineProps {
  isOpen: boolean;
  workflowState: string;
  canClick: boolean;
  macroRunning: boolean;
}

type Props = ScreenProps & MachineProps;

interface State {
  macros: MacroRecord[];
  loaded: boolean;
  loadFailed: boolean;
  selected: MacroRecord | null;
  confirming: boolean;
  /** The editor sheet: `macro` null creates a new macro. */
  editor: { macro: MacroRecord | null } | null;
  width: number;
}

const blockedText = (reason: RunBlockReason | null): string => {
  switch (reason) {
  case 'not-connected':
    return i18n._('Connect to the machine first (connection chip in the status bar).');
  case 'job-running':
    return i18n._('A program is running. Macros cannot run until it has finished.');
  case 'not-ready':
    return i18n._('The machine must be Idle to run a macro.');
  default:
    return '';
  }
};

class MacrosScreen extends React.Component<Props, State> {
  state: State = {
    macros: [],
    loaded: false,
    loadFailed: false,
    selected: null,
    confirming: false,
    editor: null,
    width: 0,
  };

  private rootRef = React.createRef<HTMLDivElement>();

  private unmounted = false;

  private fetchSeq = 0;

  componentDidMount() {
    // StrictMode unmounts and remounts the same instance in development
    this.unmounted = false;
    this.fetchMacros();
    typedController.addListener('config:change', this.handleConfigChange);
    window.addEventListener('resize', this.measure);
    this.measure();
  }

  componentDidUpdate(prevProps: Props) {
    if (this.props.isActive && !prevProps.isActive) {
      this.fetchMacros();
    }
    if (this.props.orientation !== prevProps.orientation || this.props.isActive !== prevProps.isActive) {
      this.measure();
    }
  }

  componentWillUnmount() {
    this.unmounted = true;
    typedController.removeListener('config:change', this.handleConfigChange);
    window.removeEventListener('resize', this.measure);
  }

  private measure = () => {
    const el = this.rootRef.current;
    if (el && el.clientWidth > 0 && el.clientWidth !== this.state.width) {
      this.setState({ width: el.clientWidth });
    }
  };

  private handleConfigChange = () => {
    this.fetchMacros();
  };

  private fetchMacros = async () => {
    const seq = ++this.fetchSeq;
    try {
      const res = await api.macros.fetch();
      if (this.unmounted || seq !== this.fetchSeq) {
        return;
      }
      const records: MacroRecord[] = (res.body.records || []).map((r: MacroRecord) => ({
        id: r.id, name: r.name, content: r.content || '',
      }));
      this.setState({ macros: records, loaded: true, loadFailed: false });
    } catch {
      if (!this.unmounted && seq === this.fetchSeq) {
        this.setState({ loaded: true, loadFailed: true });
      }
    }
  };

  private open = (macro: MacroRecord) => {
    this.setState({ selected: macro, confirming: false });
  };

  private closeSheet = () => {
    this.setState({ selected: null, confirming: false });
  };

  private allowed() {
    return runAvailability(this.props);
  }

  private handleRun = () => {
    const { selected } = this.state;
    // Checked again here, not only when rendering: the state may have changed since the sheet opened.
    if (!selected || !this.allowed().allowed) {
      return;
    }
    if (tabletPrefs.get().confirmMotionMacros && hasMotionWords(selected.content)) {
      this.setState({ confirming: true });
      return;
    }
    this.runMacro(selected);
  };

  private handleConfirmRun = () => {
    const { selected } = this.state;
    this.setState({ confirming: false });
    if (selected && this.allowed().allowed) {
      this.runMacro(selected);
    }
  };

  private runMacro(macro: MacroRecord) {
    typedController.commands.macroRun(macro.id, controller.context, (err) => {
      if (err) {
        showToast(i18n._('Macro "{{- name}}" was rejected: {{- message}}', {
          name: macro.name,
          message: ackErrorMessage(err, i18n._('unknown error')),
        }), 'danger', 8000);
        return;
      }
      showToast(i18n._('Macro "{{- name}}" started', { name: macro.name }), 'ok');
    });
    this.setState({ selected: null });
  }

  private handleLoad = () => {
    const { selected } = this.state;
    if (!selected || !this.props.isOpen) {
      return;
    }
    typedController.commands.macroLoad(selected.id, controller.context, (err) => {
      if (err) {
        showToast(i18n._('Macro "{{- name}}" could not be loaded: {{- message}}', {
          name: selected.name,
          message: ackErrorMessage(err, i18n._('unknown error')),
        }), 'danger', 8000);
        return;
      }
      showToast(i18n._('Macro "{{- name}}" loaded as program. Switch to Run to start it.', { name: selected.name }), 'ok');
    });
    this.setState({ selected: null });
  };

  private openEditor = (macro: MacroRecord | null) => {
    this.setState({ editor: { macro }, selected: null, confirming: false });
  };

  private closeEditor = () => {
    this.setState({ editor: null });
  };

  private renderNewButton(testId: string) {
    return (
      <TouchButton
        variant="primary" icon="plus"
        data-testid={testId} onClick={() => this.openEditor(null)}
      >
        {i18n._('New Macro')}
      </TouchButton>
    );
  }

  private renderEmpty() {
    return (
      <Card tone="sunk" className={styles.empty} data-testid="tablet-macros-empty">
        <EmptyArt />
        <h1 className={styles.emptyTitle}>{i18n._('No macros yet')}</h1>
        <p className={styles.emptyText}>
          {i18n._('Macros are saved G-code snippets you run with one tap, for example to set a work zero or park the spindle. Tap New Macro to create one.')}
        </p>
        {this.renderNewButton('tablet-macros-new-empty')}
      </Card>
    );
  }

  private renderCode(content: string) {
    return <CodeBlock code={content} maxHeight={this.props.orientation === 'landscape' ? '30vh' : undefined} data-testid="tablet-macros-content" />;
  }

  private renderSheet() {
    const { selected, macros, confirming } = this.state;
    const { allowed, reason } = this.allowed();
    const missing = !!selected && !macros.some((m) => m.id === selected.id);
    return (
      <>
        <Sheet
          open={!!selected && !confirming}
          onClose={this.closeSheet}
          title={selected ? selected.name : ''}
          data-testid="tablet-macros-sheet"
          footer={(
            <div className={styles.actions}>
              <TouchButton
                className={styles.actionRun}
                variant="primary" size="xl" icon="run"
                disabled={!allowed}
                data-testid="tablet-macros-run" onClick={this.handleRun}
              >
                {i18n._('Run')}
              </TouchButton>
              <TouchButton
                className={styles.actionLoad}
                variant="secondary" size="lg"
                disabled={!this.props.isOpen}
                data-testid="tablet-macros-load" onClick={this.handleLoad}
              >
                {i18n._('Load as program')}
              </TouchButton>
              <TouchButton
                className={styles.actionEdit}
                variant="secondary" size="lg" icon="edit"
                data-testid="tablet-macros-edit" onClick={() => selected && this.openEditor(selected)}
              >
                {i18n._('Edit')}
              </TouchButton>
            </div>
          )}
        >
          {selected && <TraitBadges content={selected.content} className={styles.sheetBadges} />}
          {this.renderCode(selected ? selected.content : '')}
          {missing && (
            <InlineMessage tone="warn" className={styles.note} data-testid="tablet-macros-missing">
              {i18n._('This macro was changed or deleted on the server.')}
            </InlineMessage>
          )}
          {!allowed && (
            <InlineMessage tone="info" className={styles.note} data-testid="tablet-macros-blocked">
              {blockedText(reason)}
            </InlineMessage>
          )}
        </Sheet>
        <ConfirmDialog
          open={confirming}
          title={i18n._('Run macro with motion?')}
          message={(
            <>
              {i18n._('"{{- name}}" moves the machine. Make sure the work area is clear.', { name: selected ? selected.name : '' })}
              {selected && <TraitBadges content={selected.content} className={styles.confirmBadges} />}
            </>
          )}
          confirmLabel={i18n._('Run')}
          data-testid="tablet-macros-confirm"
          onConfirm={this.handleConfirmRun}
          onCancel={() => this.setState({ confirming: false })}
        />
      </>
    );
  }

  render() {
    const { macros, loaded, loadFailed, editor, width } = this.state;
    const columns = gridColumns(this.props.orientation, width);
    return (
      <div className={styles.root} ref={this.rootRef} data-testid="tablet-macros-screen">
        {loadFailed && (
          <InlineMessage
            tone="danger" title={i18n._('Could not load the macros')}
            data-testid="tablet-macros-error"
            actions={<TouchButton onClick={this.fetchMacros}>{i18n._('Retry')}</TouchButton>}
          >
            {i18n._('The server did not answer. Check the connection and try again.')}
          </InlineMessage>
        )}
        {loaded && !loadFailed && macros.length === 0 && this.renderEmpty()}
        {macros.length > 0 && (
          <>
            <div className={styles.toolbar}>{this.renderNewButton('tablet-macros-new')}</div>
            <div
              className={styles.grid} data-testid="tablet-macros-grid" data-columns={columns}
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {macros.map((macro) => (
                <button
                  key={macro.id} type="button" className={styles.tile}
                  data-testid="tablet-macros-tile" data-macro-id={macro.id} data-macro-name={macro.name}
                  onClick={() => this.open(macro)}
                >
                  <span className={styles.tileName}>{macro.name}</span>
                  <span className={styles.tileHint}>{firstLine(macro.content)}</span>
                  <TraitBadges content={macro.content} />
                </button>
              ))}
            </div>
          </>
        )}
        {this.renderSheet()}
        {editor && (
          <MacroEditor
            key={editor.macro ? editor.macro.id : 'new'}
            macro={editor.macro}
            blocked={this.props.macroRunning}
            onClose={this.closeEditor}
            onChanged={this.fetchMacros}
          />
        )}
      </div>
    );
  }
}

const Connected = connectMachine((machine: any): MachineProps => ({
  isOpen: machine.connection.isOpen,
  workflowState: machine.workflow.state,
  canClick: canClickMacro(machine),
  macroRunning: isMacroRunning(machine.feeder),
}))(MacrosScreen);

export default Connected as unknown as React.ComponentType<ScreenProps>;
