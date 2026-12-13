import noop from 'lodash/noop';
import _uniqueId from 'lodash/uniqueId';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import ColorPicker, { ContrastWarning } from 'app/components/ColorPicker';
import { BACKGROUND_COLOR_PRESETS, TEXT_COLOR_PRESETS } from 'app/components/ColorPicker/presets';
import Modal from 'app/components/Modal';
import { Nav, NavItem } from 'app/components/Navs';
import i18n from 'app/lib/i18n';
import { getActiveColorMode } from 'app/lib/theme';
import {
  DEFAULT_FONT_STACK,
  DEFAULT_FONT_SIZE,
  FONT_SIZES,
  TERMINAL_COLS,
  TERMINAL_COLS_MAX,
  TERMINAL_COLS_MIN,
  TERMINAL_ROWS,
  TERMINAL_ROWS_MAX,
  TERMINAL_ROWS_MIN
} from './constants';
import { getTerminalTheme } from './terminal-theme';

const parseInteger = (value, min, max) => {
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const n = parseInt(text, 10);
  return (n >= min && n <= max) ? n : null;
};

const describedBy = (...ids) => ids.filter(Boolean).join(' ') || undefined;

const errorStyle = { color: 'var(--color-error-text, #a94442)' };
const hintStyle = { color: 'var(--color-text-hint, #767676)', marginTop: 4 };
const groupTitleStyle = { marginBottom: 5 };
const twoColumnGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: 12 };

class Settings extends PureComponent {
    static propTypes = {
      fontSize: PropTypes.number,
      cols: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
      rows: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
      backgroundColor: PropTypes.object,
      textColor: PropTypes.object,
      onSave: PropTypes.func,
      onCancel: PropTypes.func
    };

    static defaultProps = {
      fontSize: DEFAULT_FONT_SIZE,
      cols: TERMINAL_COLS,
      rows: TERMINAL_ROWS,
      backgroundColor: { dark: null, light: null },
      textColor: { dark: null, light: null },
      onSave: noop,
      onCancel: noop
    };

    // Unique per modal instance, so several Console widgets never share element ids
    fieldId = _uniqueId('console-settings-');

    state = {
      activeKey: 'display',
      fontSize: this.props.fontSize,
      cols: String(this.props.cols),
      rows: String(this.props.rows),
      backgroundColor: this.props.backgroundColor,
      textColor: this.props.textColor,
      errors: {}
    };

    componentDidMount() {
      this.colorModeObserver = new MutationObserver(() => this.forceUpdate());
      this.colorModeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode'] });
    }

    componentWillUnmount() {
      this.colorModeObserver.disconnect();
    }

    handleChange = (name) => (event) => {
      this.setState({
        [name]: name === 'fontSize' ? Number(event.target.value) : event.target.value,
        errors: { ...this.state.errors, [name]: undefined, form: undefined }
      });
    };

    handleSave = () => {
      const cols = parseInteger(this.state.cols, TERMINAL_COLS_MIN, TERMINAL_COLS_MAX);
      const rows = parseInteger(this.state.rows, TERMINAL_ROWS_MIN, TERMINAL_ROWS_MAX);
      const errors = {};
      if (cols === null) {
        errors.cols = i18n._('Enter a number between {{min}} and {{max}}', { min: TERMINAL_COLS_MIN, max: TERMINAL_COLS_MAX });
      }
      if (rows === null) {
        errors.rows = i18n._('Enter a number between {{min}} and {{max}}', { min: TERMINAL_ROWS_MIN, max: TERMINAL_ROWS_MAX });
      }
      if (errors.cols || errors.rows) {
        this.setState({ activeKey: 'display', errors });
        return;
      }

      const { fontSize, backgroundColor, textColor } = this.state;
      // onSave returns a message when the settings cannot be applied right now
      const error = this.props.onSave({ fontSize, cols, rows, backgroundColor, textColor });
      if (error) {
        this.setState({ errors: { form: error } });
      }
    };

    handleCancel = () => {
      this.props.onCancel();
    };

    render() {
      const { activeKey, fontSize, cols, rows, backgroundColor, textColor, errors } = this.state;
      const id = this.fieldId;
      const mode = getActiveColorMode();
      const theme = getTerminalTheme(backgroundColor[mode], textColor[mode]);

      return (
        <Modal disableOverlay size="sm" onClose={this.handleCancel}>
          <Modal.Header>
            <Modal.Title>{i18n._('Console Settings')}</Modal.Title>
          </Modal.Header>
          <Modal.Body padding={false}>
            <Nav
              navStyle="tabs"
              activeKey={activeKey}
              onSelect={activeKey => this.setState({ activeKey })}
              style={{ marginTop: 15, paddingLeft: 15 }}
            >
              <NavItem eventKey="display" aria-pressed={activeKey === 'display'}>{i18n._('Display')}</NavItem>
              <NavItem eventKey="appearance" aria-pressed={activeKey === 'appearance'}>{i18n._('Appearance')}</NavItem>
            </Nav>
            <div style={{ padding: '10px 15px', minHeight: 240 }}>
              <div style={{ display: activeKey === 'appearance' ? 'block' : 'none' }}>
                <div className="form-group">
                  <div style={groupTitleStyle}><strong>{i18n._('Preview')}</strong></div>
                  <div
                    aria-hidden="true"
                    style={{
                      padding: '6px 8px',
                      border: '1px solid var(--color-border-strong, #ccc)',
                      fontFamily: DEFAULT_FONT_STACK,
                      fontSize,
                      lineHeight: 1.2,
                      letterSpacing: 1,
                      background: theme.background,
                      color: theme.foreground
                    }}
                  >
                    <div>{'> $$'}</div>
                    <div>$0=10 (Step pulse time, microseconds)</div>
                    <div>
                      {'> '}
                      <span style={{ background: theme.cursor, color: theme.cursorAccent }}>&nbsp;</span>
                    </div>
                  </div>
                  <ContrastWarning foreground={theme.foreground} background={theme.background} fontSize={fontSize} />
                </div>
                <div className="form-group">
                  <label htmlFor={`${id}-font-size`}><strong>{i18n._('Font size')}</strong></label>
                  <div style={twoColumnGridStyle}>
                    <select
                      id={`${id}-font-size`}
                      className="form-control"
                      value={fontSize}
                      onChange={this.handleChange('fontSize')}
                    >
                      {FONT_SIZES.map(size => (
                        <option key={size} value={size}>{size}</option>
                  ))}
                    </select>
                  </div>
                </div>

                <div className="form-group" role="group" aria-labelledby={`${id}-colors`}>
                  <div id={`${id}-colors`} style={groupTitleStyle}>
                    <strong>{i18n._('Terminal colors')}</strong> ({mode === 'dark' ? i18n._('Dark') : i18n._('Light')})
                  </div>
                  <div style={twoColumnGridStyle}>
                    <div>
                      <ColorPicker
                        id={`${id}-background`}
                        label={i18n._('Background color')}
                        color={theme.background}
                        presets={BACKGROUND_COLOR_PRESETS[mode]}
                        isDefault={backgroundColor[mode] === null}
                        onChange={(value) => this.setState({
                          backgroundColor: { ...backgroundColor, [mode]: value },
                          errors: { ...this.state.errors, form: undefined }
                        })}
                      />
                    </div>
                    <div>
                      <ColorPicker
                        id={`${id}-text`}
                        label={i18n._('Text color')}
                        color={theme.foreground}
                        presets={TEXT_COLOR_PRESETS[mode]}
                        isDefault={textColor[mode] === null}
                        onChange={value => this.setState({
                          textColor: { ...textColor, [mode]: value },
                          errors: { ...this.state.errors, form: undefined }
                        })}
                      />
                    </div>
                  </div>
                </div>

              </div>
              <div style={{ display: activeKey === 'display' ? 'block' : 'none' }}>
                <div className="form-group" role="group" aria-labelledby={`${id}-size`}>
                  <div id={`${id}-size`} style={groupTitleStyle}><strong>{i18n._('Terminal size')}</strong></div>
                  <div style={twoColumnGridStyle}>
                    <div>
                      <label htmlFor={`${id}-cols`}>{i18n._('Columns')}</label>
                      <input
                        id={`${id}-cols`}
                        type="text"
                        inputMode="numeric"
                        className="form-control"
                        aria-invalid={!!errors.cols}
                        aria-describedby={describedBy(errors.cols && `${id}-cols-error`, `${id}-size-hint`)}
                        value={cols}
                        onChange={this.handleChange('cols')}
                      />
                      {errors.cols && <small id={`${id}-cols-error`} style={errorStyle}>{errors.cols}</small>}
                    </div>
                    <div>
                      <label htmlFor={`${id}-rows`}>{i18n._('Rows')}</label>
                      <input
                        id={`${id}-rows`}
                        type="text"
                        inputMode="numeric"
                        className="form-control"
                        aria-invalid={!!errors.rows}
                        aria-describedby={describedBy(errors.rows && `${id}-rows-error`, `${id}-size-hint`)}
                        value={rows}
                        onChange={this.handleChange('rows')}
                      />
                      {errors.rows && <small id={`${id}-rows-error`} style={errorStyle}>{errors.rows}</small>}
                    </div>
                  </div>
                  <div id={`${id}-size-hint`} style={hintStyle}>
                    {i18n._('Each command must fit on one line. Use more columns for longer commands.')}
                  </div>
                </div>

              </div>
              {errors.form && <div role="alert" style={errorStyle}>{errors.form}</div>}
            </div>
          </Modal.Body>
          <Modal.Footer>
            <button type="button" className="btn btn-default" onClick={this.handleCancel}>
              {i18n._('Cancel')}
            </button>
            <button type="button" className="btn btn-primary" onClick={this.handleSave}>
              {i18n._('Save Changes')}
            </button>
          </Modal.Footer>
        </Modal>
      );
    }
}

export default Settings;
