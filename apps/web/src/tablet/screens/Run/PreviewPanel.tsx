import React from 'react';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import { Card, SegmentedControl, TouchButton } from '../../ui';
import ToolpathPreview from './ToolpathPreview';
import type { ToolpathData } from 'app/lib/gcode-sim/toolpath';
import Toolpath3D, { type FailReason } from './viewer3d/Toolpath3D';
import { decideViewMode, detectWebGL, readViewMode, writeViewMode, type ViewMode } from './viewer3d/mode';
import styles from './PreviewPanel.styl';

interface Props {
  toolpath: ToolpathData | null;
  doneSegments: number;
  toolX: number | null;
  toolY: number | null;
  toolZ: number | null;
  active: boolean;
  emptyText: string;
  /** The position and progress come from the simulation: marked with a badge, own marker color. */
  simulating?: boolean;
  /** Rendered next to the 2D/3D switch while no simulation runs (the Simulate button). */
  simulateAction?: React.ReactNode;
  /** The card fills the Run screen: the corner button shrinks it again. */
  expanded?: boolean;
  onToggleExpand?: () => void;
}

interface State {
  preferred: ViewMode;
  webgl: boolean;
}

/** Once WebGL failed in this page it stays off: the 2D view stands in until the page is reloaded. */
let webglFailed = false;
let webglProbe: boolean | null = null;

const webglUsable = (): boolean => {
  if (webglFailed) {
    return false;
  }
  if (webglProbe === null) {
    webglProbe = detectWebGL();
  }
  return webglProbe;
};

/**
 * The preview card of the Run screen: a 3D view (default) or the 2D top view, switched in the top left corner.
 * The choice is stored per device. Without WebGL, or when the renderer fails, the 2D view is shown with a note.
 */
class PreviewPanel extends React.PureComponent<Props, State> {
  state: State = { preferred: readViewMode(), webgl: webglUsable() };

  private choose = (mode: ViewMode) => {
    writeViewMode(mode);
    this.setState({ preferred: mode });
  };

  private handleFail = (reason: FailReason) => {
    log.warn(`The 3D toolpath view is off for this page (${reason}); showing the 2D view.`);
    webglFailed = true;
    this.setState({ webgl: false });
  };

  render() {
    const { toolpath, doneSegments, toolX, toolY, toolZ, active, emptyText, simulating, simulateAction, expanded, onToggleExpand } = this.props;
    const { preferred, webgl } = this.state;
    const decision = decideViewMode(preferred, webgl);
    const corner = (
      <>
        <SegmentedControl<ViewMode>
          aria-label={i18n._('Preview mode')}
          data-testid="tablet-run-preview-mode"
          fill={false}
          value={decision.mode}
          onChange={this.choose}
          options={[
            { value: '3d', label: '3D', disabled: !webgl, testId: 'tablet-run-preview-mode-3d' },
            { value: '2d', label: '2D', testId: 'tablet-run-preview-mode-2d' },
          ]}
        />
        {simulating ? (
          <span className={styles.badge} data-testid="tablet-run-sim-badge">{i18n._('SIMULATION')}</span>
        ) : simulateAction}
        {onToggleExpand && (
          <TouchButton
            size="md" variant="secondary" icon={expanded ? 'shrink' : 'expand'}
            aria-label={expanded ? i18n._('Shrink preview') : i18n._('Enlarge preview')}
            pressed={expanded}
            data-testid="tablet-run-preview-expand"
            onClick={onToggleExpand}
            // the button floats over the gesture surface of the preview
            onPointerDown={(event) => event.stopPropagation()}
          />
        )}
        {decision.fellBack && (
          <span className={styles.note} data-testid="tablet-run-preview-note">
            {i18n._('3D is not available on this device. Showing the 2D view.')}
          </span>
        )}
      </>
    );
    return (
      <Card tone="sunk" padding="none" className={styles.card}>
        {/* keyed by mode: a switch builds a fresh canvas and releases the other one's GPU context */}
        <div
          data-testid="tablet-run-preview"
          data-mode={decision.mode}
          data-fallback={decision.fellBack ? '1' : '0'}
          data-simulating={simulating ? '1' : '0'}
          data-segments={toolpath ? toolpath.count : 0}
          className={styles.surface}
        >
          {decision.mode === '3d' ? (
            <Toolpath3D
              key="3d"
              toolpath={toolpath} doneSegments={doneSegments}
              toolX={toolX} toolY={toolY} toolZ={toolZ}
              simulating={simulating}
              active={active} emptyText={emptyText}
              corner={corner} onFail={this.handleFail}
            />
          ) : (
            <ToolpathPreview
              key="2d"
              toolpath={toolpath} doneSegments={doneSegments}
              toolX={toolX} toolY={toolY}
              simulating={simulating}
              active={active} emptyText={emptyText}
              corner={corner}
            />
          )}
        </div>
      </Card>
    );
  }
}

export default PreviewPanel;
