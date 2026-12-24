import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import { ProgressBar } from 'react-bootstrap';
import { Button } from 'app/components/Buttons';
import Modal from 'app/components/Modal';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import {
  PROBE_STATUS_IDLE,
  PROBE_STATUS_RUNNING,
  PROBE_STATUS_STOPPED,
  PROBE_STATUS_STOPPING,
  PROBE_STATUS_SUCCEEDED,
  STEP_PROBE
} from './constants';
import ProbeDiagram from './ProbeDiagram';
import { getOperationName, getResultRows, getStartInstruction, getStepDescription, getWarnings } from './wizardHelpers';
import styles from './index.styl';

const isComment = (line) => line.startsWith(';') || line.startsWith('%');

// Shows what a probe run does. Before the run, the user can start it. During the run, the dialog shows
// the progress and a Stop button, and after it the result.
class ProbeDialog extends PureComponent {
  static propTypes = {
    // The request to run (see the server's controllers/utils/probe-sequence.js)
    request: PropTypes.object.isRequired,
    // The state of the run; its status is PROBE_STATUS_IDLE before the start
    run: PropTypes.object.isRequired,
    units: PropTypes.string.isRequired,
    canRun: PropTypes.bool,
    onRun: PropTypes.func.isRequired,
    onStop: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired
  };

  state = {
    // What the run will do: { profile, wcs, steps, lines }
    preview: null,
    isGcodeVisible: false,
    error: ''
  };

  isUnmounted = false;

  activeStep = null;

  componentDidMount() {
    if (this.props.run.status !== PROBE_STATUS_IDLE) {
      return; // the run has its own steps
    }
    controller.command('probe:preview', this.props.request, (err, preview) => {
      if (!this.isUnmounted) {
        this.setState(err ? { error: err.message } : { preview });
      }
    });
  }

  componentDidUpdate(prevProps) {
    // Keeps the active step of a long list visible
    if (this.activeStep && this.props.run.finishedSteps !== prevProps.run.finishedSteps) {
      const list = this.activeStep.parentNode;
      list.scrollTop = this.activeStep.offsetTop - (list.clientHeight / 2);
    }
  }

  componentWillUnmount() {
    this.isUnmounted = true;
  }

  setActiveStep = (node) => {
    // React first clears the reference of the last step, then sets the one of the new step
    this.activeStep = node;
  };

  toggleGcode = () => {
    this.setState(({ isGcodeVisible }) => ({ isGcodeVisible: !isGcodeVisible }));
  };

  /**
   * @brief Counts the finished touches: a touch has a fast and a slow pass.
   * @param plan - what the run does
   * @return { finishedTouches, touches }
   */
  getTouchCount({ steps }) {
    const { run } = this.props;
    return {
      finishedTouches: Math.floor((run.contacts || []).length / 2),
      touches: steps.filter(({ type }) => type === STEP_PROBE).length / 2
    };
  }

  renderStatus(plan) {
    const { run } = this.props;
    const { status, message, finishedSteps, finishedLines } = run;

    if (status === PROBE_STATUS_SUCCEEDED) {
      return <div className="alert alert-success" role="status">{i18n._('Probing completed.')}</div>;
    }
    if (status === PROBE_STATUS_RUNNING || status === PROBE_STATUS_STOPPING) {
      const { finishedTouches, touches } = this.getTouchCount(plan);
      const hasSteps = (plan.steps.length > 0);
      const progressText = hasSteps
        ? i18n._('Touch {{current}} of {{total}}', { current: Math.min(finishedTouches + 1, touches), total: touches })
        : i18n._('Probing...');
      return (
        <div role="status">
          <div className={styles.progressText}>
            {status === PROBE_STATUS_STOPPING ? i18n._('Waiting for the machine to stop...') : progressText}
          </div>
          <ProgressBar
            style={{ marginBottom: 10 }}
            bsStyle={status === PROBE_STATUS_STOPPING ? 'warning' : 'info'}
            min={0}
            max={hasSteps ? plan.steps.length : plan.lines.length}
            now={hasSteps ? finishedSteps : finishedLines}
          />
        </div>
      );
    }
    return (
      <div className={classNames('alert', status === PROBE_STATUS_STOPPED ? 'alert-warning' : 'alert-danger')} role="alert">
        {status === PROBE_STATUS_STOPPED && <strong>{i18n._('Probing was stopped.')} </strong>}
        {message}
      </div>
    );
  }

  renderResults() {
    const { run, units } = this.props;
    // There are no results until the server has sent the first state of the run
    const rows = run.results ? getResultRows(run, units) : [];
    if (rows.length === 0) {
      return null;
    }

    return (
      <div className={styles.results}>
        <h5>{i18n._('Result')}</h5>
        <table className="table table-condensed">
          <tbody>
            {rows.map(({ name, value, note }) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td className={styles.resultValue}>{value}</td>
                <td>{note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  renderSteps({ steps, wcs }) {
    const { run, units } = this.props;
    const { status, finishedSteps = 0 } = run;
    const isRunning = (status === PROBE_STATUS_RUNNING);

    return (
      <div>
        <h5>{i18n._('What happens')}</h5>
        <ol className={styles.steps}>
          {steps.map((step, index) => {
            const isFinished = (index < finishedSteps);
            const isActive = isRunning && (index === finishedSteps);
            return (
              <li
                key={index} // eslint-disable-line react/no-array-index-key
                className={classNames({ [styles.finished]: isFinished, [styles.active]: isActive })}
                aria-current={isActive ? 'step' : undefined}
                ref={isActive ? this.setActiveStep : undefined}
              >
                {getStepDescription(step, { units, wcs })}
                {isFinished && <i aria-label={i18n._('finished')} className="fa fa-fw fa-check" />}
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  renderLines({ lines, steps }) {
    const { finishedLines = 0 } = this.props.run;
    // Manual lines have no steps, so the G-code itself shows the progress
    const isManual = (steps.length === 0);
    const isVisible = isManual || this.state.isGcodeVisible;

    return (
      <div>
        {!isManual && (
          <button
            type="button" className={classNames('btn', 'btn-link', styles.gcodeToggle)} aria-expanded={isVisible}
            onClick={this.toggleGcode}
          >
            <i aria-hidden="true" className={classNames('fa', 'fa-fw', isVisible ? 'fa-caret-down' : 'fa-caret-right')} />
            {i18n._('G-code')}
          </button>
        )}
        {isVisible && (
          <pre className={styles.gcode}>
            {lines.map((line, index) => (
              <div
                key={index} // eslint-disable-line react/no-array-index-key
                className={classNames({ [styles.finished]: !isComment(line) && index < finishedLines })}
              >
                {line}
              </div>
            ))}
          </pre>
        )}
      </div>
    );
  }

  renderPlan(plan) {
    const { request, run, units } = this.props;
    const { operation, params } = request;
    const { profile } = plan;
    const isBeforeRun = (run.status === PROBE_STATUS_IDLE);
    const hasSteps = (plan.steps.length > 0);

    return (
      <div className={styles.plan}>
        {profile && (
          <div className={styles.planDiagram}>
            <ProbeDiagram
              operation={operation}
              profile={profile}
              params={params}
              units={units}
              finishedTouches={run.status === PROBE_STATUS_SUCCEEDED ? Infinity : this.getTouchCount(plan).finishedTouches}
              isRunning={run.status === PROBE_STATUS_RUNNING}
            />
            {this.renderResults()}
          </div>
        )}
        <div className={styles.planSteps}>
          {isBeforeRun && profile && (
            <div>
              <p><strong>{getStartInstruction(operation, params)}</strong></p>
              {getWarnings(operation, profile).map(warning => (
                <div key={warning} className="alert alert-warning" role="alert">{warning}</div>
              ))}
            </div>
          )}
          {hasSteps && this.renderSteps(plan)}
          {this.renderLines(plan)}
        </div>
      </div>
    );
  }

  renderButtons() {
    const { run, canRun, onRun, onStop, onClose } = this.props;
    const { status } = run;

    if (status === PROBE_STATUS_IDLE) {
      return [
        <Button key="cancel" onClick={onClose}>{i18n._('Cancel')}</Button>,
        <Button
          key="run" btnStyle="primary" disabled={!canRun || !this.state.preview}
          onClick={onRun}
        >
          {i18n._('Run Probe')}
        </Button>
      ];
    }
    if (status === PROBE_STATUS_RUNNING || status === PROBE_STATUS_STOPPING) {
      return (
        <Button
          btnStyle="danger" className={styles.stopButton} disabled={status === PROBE_STATUS_STOPPING}
          onClick={onStop}
        >
          <i aria-hidden="true" className="fa fa-stop" /> {i18n._('Stop')}
        </Button>
      );
    }
    return <Button btnStyle="primary" onClick={onClose}>{i18n._('Dismiss')}</Button>;
  }

  render() {
    const { request, run, onClose } = this.props;
    const { preview, error } = this.state;
    const isBeforeRun = (run.status === PROBE_STATUS_IDLE);
    const isBusy = (run.status === PROBE_STATUS_RUNNING) || (run.status === PROBE_STATUS_STOPPING);
    // The run has no steps yet while the server has not answered
    const plan = (run.steps && run) || preview;
    const operationName = getOperationName(request.operation);

    return (
      <Modal
        disableOverlay
        size={plan && plan.profile ? 'md' : 'sm'}
        showCloseButton={!isBusy}
        onClose={isBusy ? undefined : onClose}
      >
        <Modal.Header>
          <Modal.Title>
            {operationName ? `${i18n._('Probe')}: ${operationName}` : i18n._('Probe')}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {error && <div className="alert alert-danger" role="alert">{error}</div>}
          {!isBeforeRun && this.renderStatus(plan || { steps: [], lines: [] })}
          {plan && this.renderPlan(plan)}
        </Modal.Body>
        <Modal.Footer>
          {this.renderButtons()}
        </Modal.Footer>
      </Modal>
    );
  }
}

export default ProbeDialog;
