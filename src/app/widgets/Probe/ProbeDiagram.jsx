import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import i18n from 'app/lib/i18n';
import { formatLength } from './format';
import { DIAGRAM_HEIGHT, DIAGRAM_WIDTH, createProbeDiagram, getArrowHead } from './diagramShapes';
import { getOperationName } from './wizardHelpers';
import styles from './index.styl';

const joinPoints = (points) => points.map(point => point.join(',')).join(' ');

// Draws a probe operation, and which of its touches are finished
class ProbeDiagram extends PureComponent {
  static propTypes = {
    operation: PropTypes.string.isRequired,
    profile: PropTypes.object.isRequired,
    params: PropTypes.object.isRequired,
    units: PropTypes.string.isRequired,
    finishedTouches: PropTypes.number,
    // Whether the touch after the finished ones is going on
    isRunning: PropTypes.bool
  };

  static defaultProps = {
    finishedTouches: 0,
    isRunning: false
  };

  /**
   * @brief Writes a label of the diagram.
   * @param label - { name, length, values } (see diagramShapes.js); lengths are in mm, null while the user
   *   types
   * @return the text
   */
  getLabelText({ name, length, values }) {
    const { units } = this.props;
    const lengthText = Number.isFinite(length) ? formatLength(length, units) : '';

    if (name === 'workpiece') {
      return i18n._('Workpiece');
    }
    if (name === 'plate' || name === 'sideDistance') {
      return lengthText;
    }
    if (name === 'pocket') {
      return `${i18n._('Pocket')} ~${lengthText}`;
    }
    if (name === 'bore') {
      return `⌀ ~${lengthText}`;
    }
    return Object.keys(values)
      .map(axis => `${axis}${Number.isFinite(values[axis]) ? formatLength(values[axis], units, { hasUnit: false }) : ''}`)
      .join(' ');
  }

  renderShape = (shape, index) => {
    const { type, role } = shape;
    const className = styles[`diagram-${role}`];

    if (type === 'rect') {
      const { x, y, width, height } = shape;
      return (
        <rect
          key={index}
          className={className}
          x={x}
          y={y}
          width={width}
          height={height}
          rx={3}
        />
      );
    }
    if (type === 'circle') {
      const { cx, cy, r } = shape;
      return (
        <circle
          key={index}
          className={className}
          cx={cx}
          cy={cy}
          r={r}
        />
      );
    }
    if (type === 'line') {
      return (
        <polyline
          key={index}
          className={className}
          points={joinPoints(shape.points)}
          fill="none"
        />
      );
    }
    if (type === 'arrow') {
      const { from, to, touchIndex } = shape;
      const { finishedTouches, isRunning } = this.props;
      return (
        <g
          key={index}
          className={classNames(className, {
            [styles.finished]: touchIndex < finishedTouches,
            [styles.active]: isRunning && touchIndex === finishedTouches
          })}
        >
          <line
            x1={from[0]}
            y1={from[1]}
            x2={to[0]}
            y2={to[1]}
          />
          <polygon points={joinPoints(getArrowHead(from, to))} />
        </g>
      );
    }
    return (
      <text
        key={index}
        className={className}
        x={shape.x}
        y={shape.y}
        textAnchor={shape.anchor}
      >
        {this.getLabelText(shape.label)}
      </text>
    );
  };

  render() {
    const { operation, profile, params } = this.props;

    return (
      <svg
        className={styles.diagram}
        viewBox={`0 0 ${DIAGRAM_WIDTH} ${DIAGRAM_HEIGHT}`}
        role="img"
        aria-label={getOperationName(operation)}
      >
        {createProbeDiagram(operation, profile, params).map(this.renderShape)}
      </svg>
    );
  }
}

export default ProbeDiagram;
