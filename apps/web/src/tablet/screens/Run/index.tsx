import React from 'react';
import api from 'app/api';
import controller, { typedController } from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import connectMachine from 'app/lib/machine/connectMachine';
import type { MachineState } from 'app/lib/machine';
import { formatBytes } from 'app/lib/numeral';
import { ServerFileError, uploadToServer } from 'app/lib/server-files';
import { Card, ConfirmDialog, Icon, InlineMessage, Sheet, TouchButton, showToast } from '../../ui';
import cx from '../../lib/cx';
import type { ScreenProps } from '../types';
import FileSheet from './FileSheet';
import Overrides from './Overrides';
import SimPreview from './SimPreview';
import { rememberRecent } from './lib/fileList';
import { DuplicateAsker, uploadErrorKey, type DuplicatePrompt } from './lib/duplicateFlow';
import {
  currentLineText, elapsedMs, formatDuration, isFinished, progressPercent, remainingMs, type ProgressInput
} from './lib/progress';
import { canSimulate } from 'app/lib/gcode-sim/rules';
import { runEnable, startBlocker, type RunInputs } from './lib/runRules';
import { rapidRatesFromSettings } from 'app/lib/gcode-sim/simulation';
import { buildToolpath, segmentsDone, type ToolpathData } from 'app/lib/gcode-sim/toolpath';
import Percent from './Percent';
import styles from './index.styl';

interface MachineProps extends ProgressInput {
  isOpen: boolean;
  port: string;
  controllerType: string;
  activeState: string;
  workflowState: string;
  name: string;
  size: number;
  /** The program is held on an M6 tool change: resuming needs a confirmation like on the desktop. */
  toolChange: boolean;
  ovFeed: number | null;
  ovSpindle: number | null;
  ovRapid: number | null;
  workX: number | null;
  workY: number | null;
  workZ: number | null;
  /** Grbl $110..$112 (max rate per axis, mm/min) for the rapid time of the simulation; null when unknown. */
  rapidX: number | null;
  rapidY: number | null;
  rapidZ: number | null;
}

type Props = ScreenProps & MachineProps;

interface State {
  filesOpen: boolean;
  /** A gcode:load / watchdir:load is in flight. */
  loading: boolean;
  /** The program text is being turned into the preview. */
  parsing: boolean;
  /** Name of the program `lines` and `toolpath` belong to. */
  contentName: string;
  lines: string[] | null;
  toolpath: ToolpathData | null;
  prompt: DuplicatePrompt | null;
  confirm: '' | 'stop' | 'unload' | 'resume';
  now: number;
  error: string;
}

/** Maps the machine store to the primitives this screen reads; shallow-equal on purpose so unrelated updates do not repaint. */
export const mapMachineToRun = (machine: MachineState): MachineProps => {
  const { connection, status, workflow, sender } = machine;
  const rapid = rapidRatesFromSettings(machine.settings ? machine.settings.raw : null);
  const holdReason = sender && sender.holdReason ? (sender.holdReason as { data?: unknown }) : null;
  return {
    isOpen: connection.isOpen,
    port: connection.port,
    controllerType: connection.controllerType,
    activeState: status ? status.activeState : '',
    workflowState: workflow.state,
    name: sender ? sender.name : '',
    size: sender ? sender.size : 0,
    total: sender ? sender.total : 0,
    sent: sender ? sender.sent : 0,
    received: sender ? sender.received : 0,
    startTime: sender ? sender.startTime : 0,
    finishTime: sender ? sender.finishTime : 0,
    elapsedTime: sender ? sender.elapsedTime : 0,
    remainingTime: sender ? sender.remainingTime : 0,
    toolChange: !!(sender && sender.hold && holdReason && holdReason.data === 'M6'),
    ovFeed: status && status.overrides ? status.overrides.feed : null,
    ovSpindle: status && status.overrides ? status.overrides.spindle : null,
    ovRapid: status && status.overrides ? status.overrides.rapid : null,
    workX: status ? status.workPosition.x : null,
    workY: status ? status.workPosition.y : null,
    workZ: status ? status.workPosition.z : null,
    rapidX: rapid ? rapid.x : null,
    rapidY: rapid ? rapid.y : null,
    rapidZ: rapid ? rapid.z : null,
  };
};

const formatNumber = (value: number): string => (Math.round(value * 100) / 100).toString();

/**
 * Run screen: pick a program (server file library or upload from this device), preview it, start / pause /
 * resume / stop it, watch progress and trim feed, spindle and rapid overrides.
 *
 * Preview: a 3D view (three.js, `viewer3d/`) by default and the lightweight 2D top view (canvas) as the alternative and
 * the fallback without WebGL. The desktop visualizer widget is a class-component monolith (widget chrome, toolbars,
 * camera state, probe visualization) wired to the desktop layout and cannot be mounted without it, so the tablet has
 * its own small scene. Both views read the same toolpath library.
 */
class RunScreen extends React.Component<Props, State> {
  state: State = {
    filesOpen: false,
    loading: false,
    parsing: false,
    contentName: '',
    lines: null,
    toolpath: null,
    prompt: null,
    confirm: '',
    now: Date.now(),
    error: '',
  };

  private mounted = false;

  private tick: ReturnType<typeof setInterval> | undefined;

  private ensureTimer: ReturnType<typeof setTimeout> | undefined;

  private parseTimer: ReturnType<typeof setTimeout> | undefined;

  private fetching = false;

  private asker = new DuplicateAsker((prompt) => {
    if (this.mounted) {
      this.setState({ prompt });
    }
  });

  componentDidMount() {
    this.mounted = true;
    controller.addListener('gcode:load', this.handleGcodeLoad);
    controller.addListener('gcode:unload', this.handleGcodeUnload);
    this.syncTick();
    this.scheduleEnsureContent();
  }

  componentDidUpdate(prev: Props) {
    const { name, total, port, workflowState, isActive } = this.props;
    if (prev.name !== name || prev.total !== total || prev.port !== port) {
      this.scheduleEnsureContent();
    }
    if (prev.workflowState !== workflowState || prev.isActive !== isActive) {
      this.syncTick();
    }
    // The program is gone (unload, disconnect): drop the preview data with it.
    if (total === 0 && this.state.contentName) {
      this.clearContent();
    }
  }

  componentWillUnmount() {
    this.mounted = false;
    controller.removeListener('gcode:load', this.handleGcodeLoad);
    controller.removeListener('gcode:unload', this.handleGcodeUnload);
    clearInterval(this.tick);
    clearTimeout(this.ensureTimer);
    clearTimeout(this.parseTimer);
    this.asker.dismiss();
  }

  // The 1 s clock only runs while a program runs and the screen is visible.
  private syncTick() {
    clearInterval(this.tick);
    this.tick = undefined;
    if (this.props.isActive && this.props.workflowState !== 'idle') {
      this.tick = setInterval(() => this.setState({ now: Date.now() }), 1000);
    }
  }

  private clearContent() {
    clearTimeout(this.parseTimer);
    this.setState({ contentName: '', lines: null, toolpath: null, parsing: false });
  }

  private handleGcodeLoad = (name: string, gcode: string) => {
    this.ingest(name, gcode);
  };

  private handleGcodeUnload = () => {
    this.clearContent();
  };

  /** Splits the program and builds the preview off the event handler, so the tap that loaded it stays responsive. */
  private ingest(name: string, gcode: string) {
    clearTimeout(this.parseTimer);
    this.setState({ parsing: true, contentName: name, lines: null, toolpath: null });
    this.parseTimer = setTimeout(() => {
      if (!this.mounted) {
        return;
      }
      let toolpath: ToolpathData | null = null;
      try {
        toolpath = buildToolpath(gcode);
      } catch (err) {
        log.error('Failed to build the toolpath preview:', err);
      }
      this.setState({ lines: gcode.split('\n'), toolpath, parsing: false });
    }, 0);
  }

  // A program loaded before this screen was visited (or before a reload) is not announced again: fetch it.
  private scheduleEnsureContent() {
    clearTimeout(this.ensureTimer);
    this.ensureTimer = setTimeout(() => this.ensureContent(), 300);
  }

  private ensureContent() {
    const { total, name, port } = this.props;
    if (!this.mounted || this.fetching || !port || !(total > 0) || this.state.contentName === name) {
      return;
    }
    this.fetching = true;
    api.fetchGCode({ port })
      .then((res: { body?: { name?: string; data?: string } }) => {
        const body = res.body || {};
        // A gcode:load event may have delivered the same program meanwhile.
        if (this.mounted && body.data && this.state.contentName !== (body.name || '')) {
          this.ingest(body.name || '', body.data);
        }
      })
      .catch((res: unknown) => log.error('Failed to fetch the loaded G-code:', res))
      .then(() => {
        this.fetching = false;
      });
  }

  private runInputs(): RunInputs {
    const { isOpen, controllerType, activeState, workflowState, total } = this.props;
    return { isOpen, controllerType, activeState, workflowState, loaded: total > 0, loading: this.state.loading };
  }

  private fail(err: unknown) {
    log.error(err);
    this.setState({ loading: false });
    showToast(i18n._('The program could not be loaded.'), 'danger');
  }

  private describeUploadError(err: unknown): string {
    switch (uploadErrorKey(err)) {
    case 'name': return i18n._('The file name is not allowed.');
    case 'type': return i18n._('This file type is not supported. Use a G-code file such as .nc, .gcode or .tap.');
    case 'size': return i18n._('The file is too large.');
    case 'storage': return i18n._('The server has no free disk space left.');
    default: return i18n._('The file could not be saved on the server.');
    }
  }

  private loadServerFile = (name: string) => {
    if (!runEnable(this.runInputs()).open) {
      return;
    }
    this.setState({ filesOpen: false, loading: true, error: '' });
    typedController.commands.watchdirLoad(name, (err) => {
      if (!this.mounted) {
        return;
      }
      if (err) {
        this.fail(err);
        return;
      }
      this.setState({ loading: false });
    });
  };

  private upload = async (file: File) => {
    if (!runEnable(this.runInputs()).open) {
      return;
    }
    this.setState({ filesOpen: false, loading: true, error: '' });
    try {
      const content = await file.text();
      // Same order as the desktop: store on the server first (asking about duplicates), then load.
      const result = await uploadToServer(api.watch.saveFile, file.name, content, this.asker.ask);
      if (!this.mounted) {
        return;
      }
      if (!result.saved) {
        this.setState({ loading: false });
        return;
      }
      rememberRecent(result.name);
      typedController.commands.gcodeLoad(result.name, content, {}, (err) => {
        if (!this.mounted) {
          return;
        }
        if (err) {
          this.fail(err);
          return;
        }
        this.setState({ loading: false });
      });
    } catch (err) {
      if (!this.mounted) {
        return;
      }
      log.error(err);
      this.setState({
        loading: false,
        error: err instanceof ServerFileError ? this.describeUploadError(err) : i18n._('The file could not be saved on the server.'),
      });
    }
  };

  private start = () => {
    if (runEnable(this.runInputs()).start) {
      typedController.commands.gcodeStart();
    }
  };

  private pause = () => {
    if (runEnable(this.runInputs()).pause) {
      typedController.commands.gcodePause();
    }
  };

  private resume = () => {
    if (!runEnable(this.runInputs()).resume) {
      return;
    }
    if (this.props.toolChange) {
      this.setState({ confirm: 'resume' });
      return;
    }
    typedController.commands.gcodeResume();
  };

  private stop = () => {
    const rules = runEnable(this.runInputs());
    if (!rules.stop) {
      return;
    }
    if (rules.stopNeedsConfirm) {
      this.setState({ confirm: 'stop' });
      return;
    }
    typedController.commands.gcodeStop({ force: true });
  };

  private confirmed = () => {
    const { confirm } = this.state;
    this.setState({ confirm: '' });
    if (confirm === 'stop') {
      // Re-check: the program may have ended while the dialog was open.
      if (runEnable(this.runInputs()).stop) {
        typedController.commands.gcodeStop({ force: true });
      }
    } else if (confirm === 'unload') {
      if (runEnable(this.runInputs()).unload) {
        typedController.commands.gcodeUnload();
      }
    } else if (confirm === 'resume') {
      if (runEnable(this.runInputs()).resume) {
        typedController.commands.gcodeResume();
      }
    }
  };

  private cancelConfirm = () => this.setState({ confirm: '' });

  private hint(): string {
    switch (startBlocker(this.runInputs())) {
    case 'offline': return i18n._('Not connected. Use the connection button in the status bar.');
    case 'unsupported': return i18n._('The tablet UI supports Grbl only.');
    case 'noFile': return i18n._('Open a G-code file to start.');
    case 'notIdle': return i18n._('The machine must be Idle to start.');
    default: return '';
    }
  }

  private renderFile(rules: ReturnType<typeof runEnable>) {
    const { name, size, total } = this.props;
    const { toolpath, loading, parsing, error } = this.state;
    const bbox = toolpath ? toolpath.bbox : null;
    const loaded = total > 0;
    return (
      <Card
        className={styles.file} padding="sm"
        data-testid="tablet-run-file" aria-label={i18n._('Program')}
      >
        <div className={styles.fileInfo}>
          {loaded ? (
            <>
              <div className={styles.fileName} data-testid="tablet-run-file-name" title={name}>{name}</div>
              <div className={styles.fileMeta} data-testid="tablet-run-file-meta">
                {formatBytes(size, 0)}
                {' · '}
                {i18n._('{{- count}} lines', { count: total })}
              </div>
              {bbox && (
                <div className={styles.bbox} data-testid="tablet-run-file-bbox">
                  {(['x', 'y', 'z'] as const).map((axis) => (
                    <span key={axis} className={cx(styles.bboxAxis, styles[`axis-${axis}`])}>
                      <b>{axis.toUpperCase()}</b>
                      {`${formatNumber(bbox.min[axis])} … ${formatNumber(bbox.max[axis])}`}
                    </span>
                  ))}
                  <span className={styles.bboxUnit}>mm</span>
                </div>
              )}
              {parsing && <div className={styles.fileMeta}>{i18n._('Preparing preview...')}</div>}
            </>
          ) : (
            <div className={cx(styles.fileName, styles.fileEmpty)} data-testid="tablet-run-file-name">
              {loading ? i18n._('Loading...') : i18n._('No program loaded')}
            </div>
          )}
        </div>
        <div className={styles.fileActions}>
          <TouchButton
            variant="primary" disabled={!rules.open}
            data-testid="tablet-run-open"
            onClick={() => this.setState({ filesOpen: true })}
          >
            {i18n._('Open')}
          </TouchButton>
          <TouchButton
            variant="secondary" disabled={!rules.unload}
            data-testid="tablet-run-unload"
            onClick={() => this.setState({ confirm: 'unload' })}
          >
            {i18n._('Unload')}
          </TouchButton>
        </div>
        {error && (
          <InlineMessage tone="danger" title={i18n._('Unable to save the file')} data-testid="tablet-run-error">
            {error}
          </InlineMessage>
        )}
      </Card>
    );
  }

  private renderControls(rules: ReturnType<typeof runEnable>) {
    const hint = this.hint();
    return (
      <section className={styles.controls} data-testid="tablet-run-controls" aria-label={i18n._('Job controls')}>
        <div className={styles.buttons}>
          <TouchButton
            size="lg" variant="primary" icon="run"
            stacked disabled={!rules.start}
            data-testid="tablet-run-start" onClick={this.start}
          >
            {i18n._('Start')}
          </TouchButton>
          <TouchButton
            size="lg" variant="warn" icon="pause"
            stacked disabled={!rules.pause}
            data-testid="tablet-run-pause" onClick={this.pause}
          >
            {i18n._('Pause')}
          </TouchButton>
          <TouchButton
            size="lg" variant="primary" icon="run"
            stacked disabled={!rules.resume}
            data-testid="tablet-run-resume" onClick={this.resume}
          >
            {i18n._('Resume')}
          </TouchButton>
          <TouchButton
            size="lg" variant="danger" icon="stop"
            stacked disabled={!rules.stop}
            data-testid="tablet-run-stop" onClick={this.stop}
          >
            {i18n._('Stop')}
          </TouchButton>
        </div>
        {hint && <div className={styles.hint} data-testid="tablet-run-hint">{hint}</div>}
      </section>
    );
  }

  private renderProgress() {
    const { total, sent, received, workflowState } = this.props;
    const progress: ProgressInput = this.props;
    const percent = progressPercent(progress);
    const finished = isFinished(progress);
    const line = currentLineText(this.state.lines, sent);
    const loaded = total > 0;
    const elapsed = loaded ? elapsedMs(progress, this.state.now) : null;
    return (
      <Card
        className={styles.progress} padding="sm"
        data-testid="tablet-run-progress" aria-label={i18n._('Progress')}
      >
        <div className={styles.percentRow}>
          <span className={styles.percent} data-testid="tablet-run-percent"><Percent value={percent} /></span>
          <span
            className={cx(styles.status, {
              [styles.statusRun]: !finished && workflowState === 'running',
              [styles.statusPaused]: !finished && workflowState === 'paused',
              [styles.statusDone]: finished
            })}
            data-testid="tablet-run-status"
          >
            {finished && i18n._('Finished')}
            {!finished && workflowState === 'running' && i18n._('Running')}
            {!finished && workflowState === 'paused' && i18n._('Paused')}
            {!finished && workflowState === 'idle' && loaded && i18n._('Ready')}
          </span>
        </div>
        <div
          className={styles.bar} role="progressbar" aria-label={i18n._('Program progress')}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
        >
          <div className={styles.barFill} style={{ width: `${percent}%` }} />
        </div>
        <dl className={styles.stats}>
          <div>
            <dt>{i18n._('Sent')}</dt>
            <dd data-testid="tablet-run-sent">{sent}</dd>
          </div>
          <div>
            <dt>{i18n._('Received')}</dt>
            <dd data-testid="tablet-run-received">{received}</dd>
          </div>
          <div>
            <dt>{i18n._('Total')}</dt>
            <dd data-testid="tablet-run-total">{total}</dd>
          </div>
          <div>
            <dt>{i18n._('Elapsed')}</dt>
            <dd data-testid="tablet-run-elapsed">{formatDuration(elapsed)}</dd>
          </div>
          <div>
            <dt>{i18n._('Remaining')}</dt>
            <dd data-testid="tablet-run-remaining">{formatDuration(remainingMs(progress))}</dd>
          </div>
        </dl>
        <div className={styles.line} data-testid="tablet-run-line" title={line}>{line || ' '}</div>
      </Card>
    );
  }

  /** Progress strip above the enlarged preview: percent, state, remaining time and the current line. */
  private renderExpandedInfo() {
    const { workflowState } = this.props;
    const progress: ProgressInput = this.props;
    const percent = progressPercent(progress);
    const finished = isFinished(progress);
    const line = currentLineText(this.state.lines, this.props.sent);
    return (
      <Card tone="raised" padding="sm" className={styles.expandedInfo} data-testid="tablet-run-expanded-info">
        <span className={styles.percent} data-testid="tablet-run-expanded-percent"><Percent value={percent} /></span>
        <span className={styles.expandedState}>
          {finished && i18n._('Finished')}
          {!finished && workflowState === 'running' && i18n._('Running')}
          {!finished && workflowState === 'paused' && i18n._('Paused')}
        </span>
        <div
          className={styles.bar} role="progressbar" aria-label={i18n._('Program progress')}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
        >
          <div className={styles.barFill} style={{ width: `${percent}%` }} />
        </div>
        <span className={styles.expandedRemaining}>{formatDuration(remainingMs(progress))}</span>
        <div className={styles.line} title={line}>{line || ' '}</div>
      </Card>
    );
  }

  render() {
    const {
      orientation, isActive, ovFeed, ovSpindle, ovRapid, workX, workY, workZ, sent, total, name, rapidX, rapidY, rapidZ
    } = this.props;
    const {
      filesOpen, toolpath, lines, prompt, confirm, parsing, loading
    } = this.state;
    const rules = runEnable(this.runInputs());
    const done = segmentsDone(toolpath, sent);
    let previewEmpty = i18n._('Open a G-code file to see its toolpath.');
    if (total > 0) {
      previewEmpty = parsing ? i18n._('Preparing preview...') : i18n._('No preview available for this program.');
    } else if (loading) {
      previewEmpty = i18n._('Loading...');
    }

    return (
      <div className={styles.root} data-orientation={orientation} data-testid="tablet-run-screen">
        <div className={styles.side}>
          <div className={cx(styles.area, styles.areaFile)}>{this.renderFile(rules)}</div>
          <div className={cx(styles.area, styles.areaControls)}>{this.renderControls(rules)}</div>
          <div className={cx(styles.area, styles.areaProgress)}>{this.renderProgress()}</div>
          <div className={cx(styles.area, styles.areaOverrides)}>
            <Overrides
              feed={ovFeed} spindle={ovSpindle} rapid={ovRapid}
              enabled={rules.overrides}
            />
          </div>
        </div>
        <div className={cx(styles.area, styles.areaPreview)}>
          <SimPreview
            toolpath={toolpath}
            lines={lines}
            rapidX={rapidX} rapidY={rapidY} rapidZ={rapidZ}
            canSimulate={!parsing && canSimulate(this.runInputs())}
            doneSegments={done}
            toolX={workX}
            toolY={workY}
            toolZ={workZ}
            active={isActive}
            emptyText={previewEmpty}
            expandedInfo={this.renderExpandedInfo()}
          />
        </div>

        <FileSheet
          open={filesOpen}
          currentName={total > 0 ? name : ''}
          onClose={() => this.setState({ filesOpen: false })}
          onLoadServerFile={this.loadServerFile}
          onUpload={this.upload}
        />

        <Sheet
          open={!!prompt}
          placement="center"
          hideClose
          title={i18n._('File already exists')}
          onClose={() => this.asker.dismiss()}
          data-testid="tablet-run-duplicate"
          footer={(
            <div className={styles.duplicateActions}>
              <TouchButton
                size="lg" fullWidth data-testid="tablet-run-duplicate-cancel"
                onClick={() => this.asker.choose('cancel')}
              >
                {i18n._('Cancel')}
              </TouchButton>
              <TouchButton
                size="lg" fullWidth variant="primary"
                data-testid="tablet-run-duplicate-rename"
                onClick={() => this.asker.choose('rename')}
              >
                {i18n._('Keep both')}
              </TouchButton>
              <TouchButton
                size="lg" fullWidth variant="danger"
                data-testid="tablet-run-duplicate-overwrite"
                onClick={() => this.asker.choose('overwrite')}
              >
                {i18n._('Overwrite')}
              </TouchButton>
            </div>
          )}
        >
          {prompt && (
            <Card tone="sunk" padding="sm" className={styles.duplicate}>
              <span className={styles.duplicateIcon}><Icon name="alert" size={28} /></span>
              <div className={styles.duplicateText}>
                <p className={styles.dialogText} data-testid="tablet-run-duplicate-message">
                  {i18n._('A file named "{{- name}}" already exists on the server.', { name: prompt.name })}
                </p>
                <p className={styles.dialogText}>
                  {i18n._('Overwrite it, or keep both and save the new file as "{{- suggestedName}}"?', { suggestedName: prompt.suggestedName })}
                </p>
              </div>
            </Card>
          )}
        </Sheet>

        <ConfirmDialog
          open={confirm === 'stop'}
          title={i18n._('Stop the program?')}
          message={i18n._('The machine stops and is reset. The program cannot be continued afterwards.')}
          confirmLabel={i18n._('Stop')}
          tone="danger"
          data-testid="tablet-run-confirm-stop"
          onConfirm={this.confirmed}
          onCancel={this.cancelConfirm}
        />
        <ConfirmDialog
          open={confirm === 'unload'}
          title={i18n._('Unload the program?')}
          message={i18n._('The loaded program is removed from the machine. The file stays in the server folder.')}
          confirmLabel={i18n._('Unload')}
          tone="danger"
          data-testid="tablet-run-confirm-unload"
          onConfirm={this.confirmed}
          onCancel={this.cancelConfirm}
        />
        <ConfirmDialog
          open={confirm === 'resume'}
          title={i18n._('Tool change')}
          message={i18n._('Are you sure you want to resume program execution?')}
          confirmLabel={i18n._('Resume')}
          data-testid="tablet-run-confirm-resume"
          onConfirm={this.confirmed}
          onCancel={this.cancelConfirm}
        />
      </div>
    );
  }
}

export default connectMachine(mapMachineToRun)(RunScreen) as unknown as React.ComponentType<ScreenProps>;
