import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import { Infotip } from 'app/components/Tooltip';
import { IMPERIAL_UNITS, METRIC_UNITS } from 'app/constants';
import i18n from 'app/lib/i18n';
import { in2mm, mapValueToUnits } from 'app/lib/units';

/**
 * @brief Converts typed text to a value in mm or mm/min.
 * @param text - the text of the input
 * @param units - the display units
 * @return the value, or null if the text is not a number
 */
export const parseLength = (text, units) => {
  const trimmed = String(text).trim();
  const value = Number(trimmed);
  if (trimmed.length === 0 || !Number.isFinite(value)) {
    return null;
  }
  return (units === IMPERIAL_UNITS) ? in2mm(value) : value;
};

// A labeled input for a length, feedrate or duration. A length is in mm, its text in the display units.
class LengthInput extends PureComponent {
  static propTypes = {
    label: PropTypes.string.isRequired,
    // Explains the value in a tooltip next to the label
    help: PropTypes.string,
    // In mm or mm/min; null while the text is not a number
    value: PropTypes.number,
    units: PropTypes.string.isRequired,
    isFeedrate: PropTypes.bool,
    // The value is in seconds
    isDuration: PropTypes.bool,
    min: PropTypes.number,
    disabled: PropTypes.bool,
    onChange: PropTypes.func.isRequired
  };

  state = {
    text: this.formatValue(this.props)
  };

  handleChange = (event) => {
    const text = event.target.value;
    this.setState({ text });
    this.props.onChange(parseLength(text, this.getUnits()));
  };

  componentWillReceiveProps(nextProps) {
    const hasNewUnits = (nextProps.units !== this.props.units);
    // While the user types, this.state does not have the new text yet
    this.setState(({ text }) => {
      const isTypedValue = (nextProps.value === parseLength(text, this.getUnits(nextProps)));
      return (hasNewUnits || !isTypedValue) ? { text: this.formatValue(nextProps) } : {};
    });
  }

  /**
   * @brief Gets the units of the text: a duration has no length units, so it is not converted.
   * @param props - the props to use
   * @return the units
   */
  getUnits({ units, isDuration } = this.props) {
    return isDuration ? METRIC_UNITS : units;
  }

  formatValue(props) {
    const { value } = props;
    return (typeof value === 'number') ? String(mapValueToUnits(value, this.getUnits(props))) : '';
  }

  render() {
    const { label, help, value, units, isFeedrate, isDuration, min, disabled } = this.props;
    const isMetric = (units === METRIC_UNITS);
    const lengthUnits = isMetric ? i18n._('mm') : i18n._('in');
    const feedrateUnits = isMetric ? i18n._('mm/min') : i18n._('in/min');
    const inputUnits = isFeedrate ? feedrateUnits : lengthUnits;
    const isInvalid = (typeof value !== 'number') || (typeof min === 'number' && value < min);

    return (
      <div className={isInvalid ? 'form-group has-error' : 'form-group'}>
        <label className="control-label">
          {label}
          {help && '\u00a0' /* keeps the icon next to the last word */}
          {help && (
            <Infotip placement="top" content={help} tooltipStyle={{ maxWidth: 280 }}>
              <i className="fa fa-info-circle text-muted" />
            </Infotip>
          )}
        </label>
        <div className="input-group input-group-sm">
          <input
            type="number"
            className="form-control"
            aria-label={label}
            value={this.state.text}
            step={isMetric ? 1 : 0.1}
            disabled={disabled}
            onChange={this.handleChange}
          />
          <span className="input-group-addon">{isDuration ? 's' : inputUnits}</span>
        </div>
      </div>
    );
  }
}

export default LengthInput;
