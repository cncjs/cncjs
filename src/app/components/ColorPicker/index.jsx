import PropTypes from 'prop-types';
import React from 'react';
import i18n from 'app/lib/i18n';
import { normalizeHexColor } from 'app/lib/color-utils';
import styles from './index.styl';

const ColorPicker = ({ id, label, color, isDefault, presets, onChange }) => {
  const listId = presets ? `${id}-presets` : undefined;
  const labelId = `${id}-label`;
  const valueId = `${id}-value`;

  return (
    <div role="group" aria-labelledby={labelId}>
      <label id={labelId} htmlFor={id}>{label}</label>
      <div className={styles.row}>
        <input
          id={id}
          type="color"
          list={listId}
          className={`form-control ${styles.swatch}`}
          value={color}
          aria-describedby={valueId}
          onChange={(event) => {
            const value = normalizeHexColor(event.target.value);
            if (value) {
              onChange(value);
            }
          }}
        />
        {presets && (
          <datalist id={listId}>
            {presets.map(value => (
              <option key={value} value={value}>{value}</option>
            ))}
          </datalist>
        )}
        <code id={valueId} className={styles.hex}>{color.toUpperCase()}</code>
        <button
          type="button"
          className={styles.reset}
          title={i18n._('Reset')}
          aria-label={i18n._('Reset')}
          disabled={isDefault}
          onClick={() => onChange(null)}
        >
          <i aria-hidden="true" className="fa fa-undo" />
        </button>
      </div>
    </div>
  );
};

ColorPicker.propTypes = {
  id: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  color: PropTypes.string.isRequired,
  isDefault: PropTypes.bool.isRequired,
  presets: PropTypes.arrayOf(PropTypes.string),
  onChange: PropTypes.func.isRequired
};

export { default as ContrastWarning } from './ContrastWarning';
export default ColorPicker;
