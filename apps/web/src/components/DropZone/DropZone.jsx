import PropTypes from 'prop-types';
import React, { useRef } from 'react';

const hasFiles = (event) => {
  const types = event.dataTransfer && event.dataTransfer.types;
  return !!types && Array.prototype.indexOf.call(types, 'Files') >= 0;
};

/**
 * File drop target built on native drag & drop (replaces react-dropzone 4).
 * Renders a <div>; only drags that carry files are handled. `onDrop` receives the dropped
 * files (just the first one unless `multiple`). Clicking does nothing.
 */
const DropZone = ({
  disabled = false,
  multiple = true,
  onDragEnter,
  onDragLeave,
  onDrop,
  children,
  ...props
}) => {
  // dragenter/dragleave also fire for every child element, so count the entered targets
  const dragTargets = useRef([]);

  return (
    <div
      {...props}
      onDragEnter={(event) => {
        if (disabled || !hasFiles(event)) {
          return;
        }
        event.preventDefault();
        if (dragTargets.current.indexOf(event.target) < 0) {
          dragTargets.current.push(event.target);
        }
        if (onDragEnter) {
          onDragEnter(event);
        }
      }}
      onDragOver={(event) => {
        if (disabled || !hasFiles(event)) {
          return;
        }
        // Required to make the element a valid drop target
        event.preventDefault();
        try {
          event.dataTransfer.dropEffect = 'copy';
        } catch (e) {
          // ignore
        }
      }}
      onDragLeave={(event) => {
        if (disabled || !hasFiles(event)) {
          return;
        }
        event.preventDefault();
        dragTargets.current = dragTargets.current.filter((el) => el !== event.target && event.currentTarget.contains(el));
        if (dragTargets.current.length > 0) {
          return;
        }
        if (onDragLeave) {
          onDragLeave(event);
        }
      }}
      onDrop={(event) => {
        if (disabled || !hasFiles(event)) {
          return;
        }
        // Do not let the browser open the file
        event.preventDefault();
        dragTargets.current = [];
        const files = Array.prototype.slice.call(event.dataTransfer.files || []);
        if (files.length === 0) {
          return;
        }
        if (onDrop) {
          onDrop(multiple ? files : files.slice(0, 1), event);
        }
      }}
    >
      {children}
    </div>
  );
};

DropZone.propTypes = {
  disabled: PropTypes.bool,
  multiple: PropTypes.bool,
  onDragEnter: PropTypes.func,
  onDragLeave: PropTypes.func,
  onDrop: PropTypes.func
};

export default DropZone;
