import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import mapValues from 'lodash/mapValues';
import connectMachine from 'app/lib/machine/connectMachine';
import { mapPositionToUnits } from 'app/lib/units';
import GCodeStats from './GCodeStats';
import { mapMachineToProps } from './selectors';

class GCode extends PureComponent {
    static propTypes = {
      state: PropTypes.object,
      actions: PropTypes.object,
      units: PropTypes.string,
      total: PropTypes.number,
      sent: PropTypes.number,
      received: PropTypes.number,
      startTime: PropTypes.number,
      finishTime: PropTypes.number,
      elapsedTime: PropTypes.number,
      remainingTime: PropTypes.number
    };

    render() {
      const { units, total, sent, received, startTime, finishTime, elapsedTime, remainingTime } = this.props;
      const state = {
        ...this.props.state,
        units,
        total,
        sent,
        received,
        startTime,
        finishTime,
        elapsedTime,
        remainingTime,
        bbox: mapValues(this.props.state.bbox, (position) => {
          return mapValues(position, (pos, axis) => {
            return mapPositionToUnits(pos, units);
          });
        })
      };

      return (
        <GCodeStats state={state} actions={this.props.actions} />
      );
    }
}

export default connectMachine(mapMachineToProps)(GCode);
