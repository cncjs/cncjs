import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import _uniqueId from 'lodash/uniqueId';
import ColorPicker from 'app/components/ColorPicker';
import i18n from 'app/lib/i18n';

class Appearance extends PureComponent {
    static propTypes = {
      machinePositionColor: PropTypes.string,
      workPositionColor: PropTypes.string
    };

    id = _uniqueId('axes-appearance-');

    state = {
      machinePositionColor: this.props.machinePositionColor,
      workPositionColor: this.props.workPositionColor
    };

    componentDidMount() {
      this.colorModeObserver = new MutationObserver(() => this.forceUpdate());
      this.colorModeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode'] });
    }

    componentWillUnmount() {
      this.colorModeObserver.disconnect();
    }

    render() {
      const { machinePositionColor, workPositionColor } = this.state;
      const id = this.id;
      const style = window.getComputedStyle(document.documentElement);
      const defaultSwatchColor = style.getPropertyValue('--color-text').trim();
      return (
        <div role="group" aria-labelledby={`${id}-colors`}>
          <label id={`${id}-colors`}><strong>{i18n._('Text color')}</strong></label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: 12 }}>
            <div>
              <ColorPicker
                id={`${id}-machine-color`}
                label={i18n._('Machine Position')}
                color={machinePositionColor || defaultSwatchColor}
                isDefault={machinePositionColor === null}
                onChange={value => this.setState({ machinePositionColor: value })}
              />
            </div>
            <div>
              <ColorPicker
                id={`${id}-work-color`}
                label={i18n._('Work Position')}
                color={workPositionColor || defaultSwatchColor}
                isDefault={workPositionColor === null}
                onChange={value => this.setState({ workPositionColor: value })}
              />
            </div>
          </div>
        </div>
      );
    }
}

export default Appearance;
