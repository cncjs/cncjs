import React from 'react';
import PropTypes from 'prop-types';
import api from 'app/api';
import { Button } from 'app/components/Buttons';
import Modal from 'app/components/Modal';
import ModalTemplate from 'app/components/ModalTemplate';
import i18n from 'app/lib/i18n';
import portal from 'app/lib/portal';
import { ServerFileError, uploadToServer } from 'app/lib/server-files';

const DuplicateDialog = ({ name, suggestedName, onChoose, onClose }) => {
  const choose = (choice) => () => {
    onChoose(choice);
    onClose();
  };

  return (
    <Modal size="sm" disableOverlay={true} showCloseButton={false}>
      <Modal.Header>
        <Modal.Title>{i18n._('File already exists')}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <ModalTemplate type="warning">
          <p data-testid="duplicate-message">
            {i18n._('A file named "{{name}}" already exists on the server.', { name })}
          </p>
          <p>
            {i18n._('Overwrite it, or keep both and save the new file as "{{suggestedName}}"?', { suggestedName })}
          </p>
        </ModalTemplate>
      </Modal.Body>
      <Modal.Footer>
        <Button btnStyle="default" onClick={choose('cancel')}>
          {i18n._('Cancel')}
        </Button>
        <Button btnStyle="default" onClick={choose('rename')}>
          {i18n._('Keep both')}
        </Button>
        <Button btnStyle="danger" onClick={choose('overwrite')}>
          {i18n._('Overwrite')}
        </Button>
      </Modal.Footer>
    </Modal>
  );
};

DuplicateDialog.propTypes = {
  name: PropTypes.string,
  suggestedName: PropTypes.string,
  onChoose: PropTypes.func,
  onClose: PropTypes.func
};

const ErrorDialog = ({ message, onClose }) => (
  <Modal size="sm" disableOverlay={true} showCloseButton={false}>
    <Modal.Header>
      <Modal.Title>{i18n._('Unable to save the file')}</Modal.Title>
    </Modal.Header>
    <Modal.Body>
      <ModalTemplate type="error">
        <p data-testid="upload-error">{message}</p>
      </ModalTemplate>
    </Modal.Body>
    <Modal.Footer>
      <Button btnStyle="primary" onClick={onClose}>
        {i18n._('OK')}
      </Button>
    </Modal.Footer>
  </Modal>
);

ErrorDialog.propTypes = {
  message: PropTypes.string,
  onClose: PropTypes.func
};

// Resolves 'overwrite' | 'rename' | 'cancel'
export const askDuplicate = (name, suggestedName) => {
  let choice = 'cancel';
  return portal(({ onClose }) => (
    <DuplicateDialog
      name={name}
      suggestedName={suggestedName}
      onChoose={(value) => {
        choice = value;
      }}
      onClose={onClose}
    />
  )).then(() => choice);
};

const describeError = (err) => {
  const kind = err instanceof ServerFileError ? err.kind : 'unknown';

  if (kind === 'name') {
    return i18n._('The file name is not allowed.');
  }
  if (kind === 'type') {
    return i18n._('This file type is not supported. Use a G-code file such as .nc, .gcode or .tap.');
  }
  if (kind === 'size') {
    return i18n._('The file is too large.');
  }
  if (kind === 'storage') {
    return i18n._('The server has no free disk space left.');
  }
  return i18n._('The file could not be saved on the server.');
};

export const showUploadError = (err) => portal(({ onClose }) => (
  <ErrorDialog message={describeError(err)} onClose={onClose} />
));

// Save to the server's file folder, asking about duplicates. Resolves the saved
// name, or null when the user cancelled or saving failed (the error is shown).
export const saveToServer = (name, content) => {
  return uploadToServer(api.watch.saveFile, name, content, askDuplicate)
    .then((result) => (result.saved ? result.name : null))
    .catch((err) => showUploadError(err).then(() => null));
};
