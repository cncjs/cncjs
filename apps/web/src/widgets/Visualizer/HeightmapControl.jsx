import PropTypes from 'prop-types';
import Trigger from 'rc-trigger';
import 'rc-trigger/assets/index.css';
import React, { PureComponent } from 'react';
import { Button } from 'app/components/Buttons';
import i18n from 'app/lib/i18n';
import styles from './workflow-control.styl';

const popupAlign = {
  points: ['tr', 'br'],
  offset: [0, 5],
  overflow: { adjustX: true, adjustY: true },
};

class HeightmapControl extends PureComponent {
  static propTypes = {
    opacity: PropTypes.number.isRequired,
    onChange: PropTypes.func.isRequired,
  };

  state = { open: false };

  handleVisibilityChange = (open) => {
    this.setState({ open });
  };

  focusSlider = (open) => {
    if (open && this.slider) {
      this.slider.focus();
    }
  };

  handleCanvasPointerDown = (event) => {
    // TrackballControls stops canvas mousedown before rc-trigger's outside handler.
    const canvas = event.target;
    if (canvas.tagName === 'CANVAS' && this.container && this.container.closest('[role="region"]') && this.container.closest('[role="region"]').contains(canvas)) {
      this.setState({ open: false });
    }
  };

  componentDidUpdate(prevProps, prevState) {
    if (this.state.open && !prevState.open) {
      document.addEventListener('mousedown', this.handleCanvasPointerDown, true);
    } else if (!this.state.open && prevState.open) {
      document.removeEventListener('mousedown', this.handleCanvasPointerDown, true);
    }
  }

  componentWillUnmount() {
    document.removeEventListener('mousedown', this.handleCanvasPointerDown, true);
  }

  handleKeyDown = (event) => {
    if (this.state.open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.setState({ open: false }, () => {
        const trigger = this.container && this.container.querySelector('button');
        if (trigger) {
          trigger.focus();
        }
      });
    }
  };

  handleOpacityChange = (event) => {
    this.props.onChange(event.currentTarget.valueAsNumber);
  };

  setSlider = (slider) => {
    this.slider = slider;
  };

  setContainer = (container) => {
    this.container = container;
  };

  renderPanel() {
    const { opacity } = this.props;

    return (
      <div role="dialog" aria-label={i18n._('Heightmap opacity')} onKeyDownCapture={this.handleKeyDown}>
        <div className={styles.heightmapLabel}>
          <span>{i18n._('Heightmap opacity')}</span>
          <span>{opacity}%</span>
        </div>
        <input
          className={styles.heightmapRange}
          type="range"
          aria-label={i18n._('Heightmap opacity')}
          ref={this.setSlider}
          min={0}
          max={100}
          step={5}
          value={opacity}
          onChange={this.handleOpacityChange}
        />
        <p className={styles.heightmapHelp}>
          {i18n._('Lower the opacity to see the toolpath more clearly. The Z-offset labels remain visible.')}
        </p>
      </div>
    );
  }

  render() {
    const { opacity } = this.props;
    const { open } = this.state;

    return (
      <div className={styles.heightmapControl} ref={this.setContainer}>
        <Trigger
          action={['click']}
          popup={this.renderPanel()}
          popupVisible={open}
          onPopupVisibleChange={this.handleVisibilityChange}
          afterPopupVisibleChange={this.focusSlider}
          popupAlign={popupAlign}
          popupClassName={styles.heightmapPanel}
          popupStyle={{ position: 'fixed' }}
          zIndex={1000}
        >
          <Button
            btnStyle="flat"
            btnSize="sm"
            aria-haspopup="dialog"
            aria-expanded={open}
            onKeyDown={this.handleKeyDown}
          >
            <span className={styles.heightmapTrigger}>
              <span>{i18n._('Heightmap opacity: {{opacity}}%', { opacity })}</span>
              <i aria-hidden="true" className={open ? 'fa fa-caret-up' : 'fa fa-caret-down'} />
            </span>
          </Button>
        </Trigger>
      </div>
    );
  }
}

export default HeightmapControl;
