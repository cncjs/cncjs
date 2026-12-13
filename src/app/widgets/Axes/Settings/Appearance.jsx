import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import _uniqueId from 'lodash/uniqueId';
import ColorPicker, { ContrastWarning } from 'app/components/ColorPicker';
import { POSITION_COLOR_PRESETS } from 'app/components/ColorPicker/presets';
import i18n from 'app/lib/i18n';
import { getActiveColorMode } from 'app/lib/theme';

class Appearance extends PureComponent {
    static propTypes = {
      machinePositionColor: PropTypes.object,
      workPositionColor: PropTypes.object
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
      const mode = getActiveColorMode();
      const style = window.getComputedStyle(document.documentElement);
      const surface = style.getPropertyValue('--color-surface').trim();
      const defaultSwatchColor = style.getPropertyValue('--color-text').trim();
      return (
        <div role="group" aria-labelledby={`${id}-colors`}>
          <label id={`${id}-colors`}>
            <strong>{i18n._('Text color')}</strong> ({mode === 'dark' ? i18n._('Dark') : i18n._('Light')})
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: 12 }}>
            <div>
              <ColorPicker
                id={`${id}-machine-color`}
                label={i18n._('Machine position')}
                color={machinePositionColor[mode] || defaultSwatchColor}
                presets={POSITION_COLOR_PRESETS[mode]}
                isDefault={machinePositionColor[mode] === null}
                onChange={value => this.setState({ machinePositionColor: { ...machinePositionColor, [mode]: value } })}
              />
              <ContrastWarning foreground={machinePositionColor[mode] || defaultSwatchColor} background={surface} fontSize={24} />
            </div>
            <div>
              <ColorPicker
                id={`${id}-work-color`}
                label={i18n._('Work position')}
                color={workPositionColor[mode] || defaultSwatchColor}
                presets={POSITION_COLOR_PRESETS[mode]}
                isDefault={workPositionColor[mode] === null}
                onChange={value => this.setState({ workPositionColor: { ...workPositionColor, [mode]: value } })}
              />
              <ContrastWarning foreground={workPositionColor[mode] || defaultSwatchColor} background={surface} fontSize={24} />
            </div>
          </div>
        </div>
      );
    }
}

export default Appearance;
