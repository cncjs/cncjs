import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import { Button } from 'app/components/Buttons';
import Modal from 'app/components/Modal';
import i18n from 'app/lib/i18n';
import {
  PROBE_KIND_3D_PROBE,
  PROBE_KIND_NEEDLE,
  PROBE_KIND_TOUCH_PLATE
} from './constants';
import LengthInput from './LengthInput';
import { KIND_OPERATIONS, createProfile, getKindName, getOperationName } from './wizardHelpers';

const KINDS = [PROBE_KIND_3D_PROBE, PROBE_KIND_TOUCH_PLATE, PROBE_KIND_NEEDLE];

// Creates or changes a probe profile
class EditProfile extends PureComponent {
  static propTypes = {
    // The profile to change, or null for a new one
    profile: PropTypes.object,
    units: PropTypes.string.isRequired,
    // Returns a promise that rejects with a message for the user
    onSave: PropTypes.func.isRequired,
    onDelete: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired
  };

  state = {
    profile: this.props.profile || createProfile(PROBE_KIND_3D_PROBE),
    isConfirmingDelete: false,
    error: ''
  };

  setField = (key, value) => {
    this.setState(({ profile }) => ({ profile: { ...profile, [key]: value } }));
  };

  // A new kind of probe brings its own sizes, feedrates and operations
  handleChangeKind = (event) => {
    const kind = event.target.value;
    this.setState(({ profile }) => ({
      profile: { ...profile, ...createProfile(kind), name: profile.name }
    }));
  };

  handleToggleOperation = (operation) => {
    const { operations } = this.state.profile;
    this.setField('operations', operations.includes(operation)
      ? operations.filter(item => item !== operation)
      : [...operations, operation]);
  };

  handleSave = async () => {
    try {
      await this.props.onSave(this.state.profile);
    } catch (message) {
      this.setState({ error: message });
    }
  };

  handleDelete = async () => {
    try {
      await this.props.onDelete(this.state.profile);
    } catch (message) {
      this.setState({ error: message });
    }
  };

  renderNumber(key, label, options) {
    return (
      <div className="col-xs-6" key={key}>
        <LengthInput
          label={label}
          value={this.state.profile[key]}
          units={this.props.units}
          onChange={(value) => this.setField(key, value)}
          {...options}
        />
      </div>
    );
  }

  render() {
    const { onClose } = this.props;
    const { profile, isConfirmingDelete, error } = this.state;
    const isTouchPlate = (profile.kind === PROBE_KIND_TOUCH_PLATE);
    const canSave = profile.name.trim().length > 0 && profile.operations.length > 0 &&
      Object.values(profile).every(value => value !== null);

    return (
      <Modal disableOverlay size="sm" onClose={onClose}>
        <Modal.Header>
          <Modal.Title>
            {profile.id ? i18n._('Edit Probe') : i18n._('New Probe')}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {error && <div className="alert alert-danger" role="alert">{error}</div>}
          <div className="form-group">
            <label className="control-label">{i18n._('Name')}</label>
            <input
              type="text"
              className="form-control input-sm"
              aria-label={i18n._('Name')}
              value={profile.name}
              onChange={(event) => this.setField('name', event.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="control-label">{i18n._('Type')}</label>
            <select
              className="form-control input-sm"
              aria-label={i18n._('Type')}
              value={profile.kind}
              onChange={this.handleChangeKind}
            >
              {KINDS.map(kind => <option key={kind} value={kind}>{getKindName(kind)}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="control-label">{i18n._('Switch')}</label>
            <select
              className="form-control input-sm"
              aria-label={i18n._('Switch')}
              value={profile.switchType}
              onChange={(event) => this.setField('switchType', event.target.value)}
            >
              <option value="NO">{i18n._('Normally open (NO)')}</option>
              <option value="NC">{i18n._('Normally closed (NC)')}</option>
            </select>
          </div>
          <div className="form-group">
            <label className="control-label">{i18n._('Use for')}</label>
            <div>
              {KIND_OPERATIONS[profile.kind].map(operation => (
                <label key={operation} className="checkbox-inline">
                  <input
                    type="checkbox"
                    checked={profile.operations.includes(operation)}
                    onChange={() => this.handleToggleOperation(operation)}
                  />
                  {getOperationName(operation)}
                </label>
              ))}
            </div>
          </div>
          <div className="form-group">
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={profile.isTestRequired}
                onChange={(event) => this.setField('isTestRequired', event.target.checked)}
              />
              {i18n._('Test the probe by hand before each run')}
            </label>
          </div>
          <div className="row">
            {!isTouchPlate && this.renderNumber('tipDiameter', i18n._('Tip Diameter'), { min: 0 })}
            {isTouchPlate && this.renderNumber('plateThickness', i18n._('Touch Plate Thickness'), { min: 0 })}
            {isTouchPlate && this.renderNumber('wallThickness', i18n._('Wall Thickness'), { min: 0 })}
            {this.renderNumber('searchDistance', i18n._('Search Distance'), { min: 0.1 })}
            {this.renderNumber('releaseDistance', i18n._('Release Distance'), { min: 0.05 })}
            {this.renderNumber('pauseDuration', i18n._('Pause'), { min: 0, isDuration: true })}
            {this.renderNumber('retractDistance', i18n._('Retraction Distance'), { min: 0 })}
            {this.renderNumber('fastFeedrate', i18n._('Fast Feedrate'), { min: 1, isFeedrate: true })}
            {this.renderNumber('slowFeedrate', i18n._('Slow Feedrate'), { min: 1, isFeedrate: true })}
            {this.renderNumber('travelFeedrate', i18n._('Travel Feedrate'), { min: 1, isFeedrate: true })}
          </div>
        </Modal.Body>
        <Modal.Footer>
          {profile.id && (
            <Button
              btnStyle="danger"
              className="pull-left"
              onClick={isConfirmingDelete ? this.handleDelete : () => this.setState({ isConfirmingDelete: true })}
            >
              {isConfirmingDelete ? i18n._('Delete this probe?') : i18n._('Delete')}
            </Button>
          )}
          <Button onClick={onClose}>{i18n._('Cancel')}</Button>
          <Button btnStyle="primary" disabled={!canSave} onClick={this.handleSave}>{i18n._('Save')}</Button>
        </Modal.Footer>
      </Modal>
    );
  }
}

export default EditProfile;
