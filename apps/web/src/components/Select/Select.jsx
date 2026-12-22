import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { useCallback, useEffect, useRef, useState } from 'react';

let nextId = 0;

const sameValue = (a, b) => (a !== undefined && a !== null && b !== undefined && b !== null && String(a) === String(b));

/**
 * Single-value dropdown (replaces react-select v1) with the ARIA combobox/listbox pattern:
 * the control is focusable, ArrowUp/ArrowDown/Home/End move the highlighted option, Enter/Space
 * choose it, Escape/Tab close the menu and typing a letter jumps to the next matching label.
 * A custom listbox is used instead of a native <select> because the port list renders
 * rich options (lock icon, manufacturer line).
 */
const Select = ({
  options = [],
  value,
  onChange,
  disabled = false,
  placeholder,
  noResultsText,
  optionRenderer,
  valueRenderer,
  menuContainerStyle,
  className,
  name,
  'aria-label': ariaLabel,
}) => {
  const idRef = useRef(null);
  if (idRef.current === null) {
    idRef.current = `select-${++nextId}`;
  }
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(-1);

  const selectedIndex = options.findIndex((option) => sameValue(option.value, value));
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;
  const listId = `${idRef.current}-list`;
  const optionId = (index) => `${idRef.current}-option-${index}`;

  const open = useCallback(() => {
    if (disabled) {
      return;
    }
    const firstIndex = options.length > 0 ? 0 : -1;
    setFocusedIndex(selectedIndex >= 0 ? selectedIndex : firstIndex);
    setIsOpen(true);
  }, [disabled, options.length, selectedIndex]);

  const close = useCallback(() => {
    setIsOpen(false);
  }, []);

  const choose = (index) => {
    const option = options[index];
    close();
    if (option && onChange && !sameValue(option.value, value)) {
      onChange(option);
    }
  };

  // Close when the pointer goes down outside of the component
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const handleMouseDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [isOpen]);

  // A disabled select cannot keep its menu open
  useEffect(() => {
    if (disabled) {
      setIsOpen(false);
    }
  }, [disabled]);

  // Keep the highlighted option visible
  useEffect(() => {
    if (!isOpen || !menuRef.current || focusedIndex < 0) {
      return;
    }
    const node = menuRef.current.children[focusedIndex];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, focusedIndex]);

  const typeAhead = useRef({ text: '', timer: null });
  useEffect(() => () => clearTimeout(typeAhead.current.timer), []);

  const moveFocus = (index) => {
    if (options.length === 0) {
      return;
    }
    setFocusedIndex(Math.max(0, Math.min(options.length - 1, index)));
  };

  const handleKeyDown = (event) => {
    if (disabled) {
      return;
    }
    switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp': {
      event.preventDefault();
      const step = (event.key === 'ArrowDown') ? 1 : -1;
      if (!isOpen) {
        open();
      } else {
        moveFocus(focusedIndex + step);
      }
      break;
    }
    case 'Home':
      if (isOpen) {
        event.preventDefault();
        moveFocus(0);
      }
      break;
    case 'End':
      if (isOpen) {
        event.preventDefault();
        moveFocus(options.length - 1);
      }
      break;
    case 'Enter':
    case ' ':
      event.preventDefault();
      if (!isOpen) {
        open();
      } else if (focusedIndex >= 0) {
        choose(focusedIndex);
      } else {
        close();
      }
      break;
    case 'Escape':
      if (isOpen) {
        event.preventDefault();
        event.stopPropagation(); // do not close a surrounding modal
        close();
      }
      break;
    case 'Tab':
      close();
      break;
    default:
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const state = typeAhead.current;
        clearTimeout(state.timer);
        state.text += event.key.toLowerCase();
        state.timer = setTimeout(() => {
          state.text = '';
        }, 500);
        const start = isOpen ? focusedIndex : selectedIndex;
        const labels = options.map((option) => String(option.label ?? option.value ?? '').toLowerCase());
        // Repeating the same letter cycles through the matches
        const needle = (/^(.)\1*$/.test(state.text)) ? state.text[0] : state.text;
        const offset = (needle.length === 1) ? 1 : 0;
        for (let i = 0; i < labels.length; ++i) {
          const index = (start + offset + i + labels.length) % labels.length;
          if (labels[index].startsWith(needle)) {
            if (isOpen) {
              setFocusedIndex(index);
            } else {
              choose(index);
            }
            break;
          }
        }
      }
    }
  };

  const renderLabel = (option) => (optionRenderer ? optionRenderer(option) : option.label);

  return (
    <div
      ref={rootRef}
      className={classNames(
        'Select',
        'Select--single',
        className,
        {
          'has-value': !!selected,
          'is-open': isOpen,
          'is-focused': isFocused,
          'is-disabled': disabled
        }
      )}
    >
      {name && <input type="hidden" name={name} value={selected ? String(selected.value) : ''} />}
      <div
        className="Select-control"
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={isOpen && focusedIndex >= 0 ? optionId(focusedIndex) : undefined}
        aria-disabled={disabled || undefined}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        onKeyDown={handleKeyDown}
        onMouseDown={(event) => {
          // Left button only; keep focus on the control
          if (disabled || event.button !== 0) {
            return;
          }
          event.preventDefault();
          event.currentTarget.focus();
          if (isOpen) {
            close();
          } else {
            open();
          }
        }}
      >
        <span className="Select-multi-value-wrapper">
          {selected ? (
            <div className="Select-value">
              <span className="Select-value-label">
                {valueRenderer ? valueRenderer(selected) : selected.label}
              </span>
            </div>
          ) : (
            <div className="Select-placeholder">{placeholder}</div>
          )}
        </span>
        <span className="Select-arrow-zone">
          <span className="Select-arrow" />
        </span>
      </div>
      {isOpen && (
        <div className="Select-menu-outer" style={menuContainerStyle}>
          <div
            ref={menuRef}
            className="Select-menu"
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
          >
            {options.length === 0 && noResultsText && (
              <div className="Select-noresults">{noResultsText}</div>
            )}
            {options.map((option, index) => (
              <div
                key={String(option.value)}
                id={optionId(index)}
                role="option"
                tabIndex={-1}
                aria-selected={index === selectedIndex}
                className={classNames('Select-option', {
                  'is-selected': index === selectedIndex,
                  'is-focused': index === focusedIndex
                })}
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(index);
                }}
                onMouseEnter={() => setFocusedIndex(index)}
              >
                {renderLabel(option)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

Select.propTypes = {
  options: PropTypes.arrayOf(PropTypes.shape({
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    label: PropTypes.node
  })),
  value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  onChange: PropTypes.func,
  disabled: PropTypes.bool,
  placeholder: PropTypes.node,
  noResultsText: PropTypes.node,
  optionRenderer: PropTypes.func,
  valueRenderer: PropTypes.func,
  menuContainerStyle: PropTypes.object,
  className: PropTypes.string,
  name: PropTypes.string,
  'aria-label': PropTypes.string
};

export default Select;
