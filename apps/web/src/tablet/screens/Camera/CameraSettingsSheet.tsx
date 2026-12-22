import React from 'react';
import i18n from 'app/lib/i18n';
import {
  SegmentedControl, Sheet, TouchButton,
} from '../../ui';
import {
  type DesktopCamera, type LocalCameraSupport, type MediaSource, type SourceOrigin, type TabletSource,
} from './cameraConfig';
import styles from './CameraSettingsSheet.styl';

export interface CameraSettingsSheetProps {
  open: boolean;
  desktop: DesktopCamera;
  /** The tablet's own source, undefined while it follows the desktop setting. */
  tabletSource: TabletSource | undefined;
  support: LocalCameraSupport;
  onClose: () => void;
  /** `undefined` = follow the desktop setting. */
  onSave: (source: TabletSource | undefined) => void;
}

interface FormProps extends Omit<CameraSettingsSheetProps, 'open'> {}

const describeDesktop = (desktop: DesktopCamera): string => {
  if (desktop.mediaSource === 'stream') {
    return desktop.url
      ? i18n._('Desktop setting: stream {{- url}}', { url: desktop.url })
      : i18n._('The desktop UI has no camera set up. Set one up in its Webcam widget or choose this tablet.');
  }
  return desktop.enabled
    ? i18n._('Desktop setting: camera of the browser')
    : i18n._('The desktop UI has no camera set up. Set one up in its Webcam widget or choose this tablet.');
};

/** Mounted only while open (like `Sheet`), so the form state starts from the stored values each time. */
const CameraSettingsForm = ({ desktop, tabletSource, support, onClose, onSave }: FormProps) => {
  const [origin, setOrigin] = React.useState<SourceOrigin>(tabletSource ? 'tablet' : 'desktop');
  // The tablet's own camera only works on https/localhost: on plain http the sheet offers only a stream address
  const canUseLocal = support === 'ok';
  const [mediaSource, setMediaSource] = React.useState<MediaSource>(
    tabletSource && (canUseLocal || tabletSource.mediaSource === 'stream')
      ? tabletSource.mediaSource
      : (desktop.mediaSource === 'local' ? 'stream' : desktop.mediaSource),
  );
  const [url, setUrl] = React.useState(tabletSource ? tabletSource.url : desktop.url);
  const [deviceId, setDeviceId] = React.useState(tabletSource ? tabletSource.deviceId : '');
  const [devices, setDevices] = React.useState<MediaDeviceInfo[]>([]);

  const wantsLocal = origin === 'tablet' && mediaSource === 'local' && canUseLocal;
  React.useEffect(() => {
    if (!wantsLocal || !navigator.mediaDevices.enumerateDevices) {
      return undefined;
    }
    let cancelled = false;
    navigator.mediaDevices.enumerateDevices()
      .then((all) => {
        if (!cancelled) {
          setDevices(all.filter((d) => d.kind === 'videoinput'));
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [wantsLocal]);

  const trimmed = url.trim();
  const canSave = origin === 'desktop' || mediaSource === 'local' || trimmed !== '';

  const save = () => {
    if (!canSave) {
      return;
    }
    if (origin === 'desktop') {
      onSave(undefined);
      return;
    }
    onSave({
      origin: 'tablet', mediaSource, deviceId: mediaSource === 'local' ? deviceId : '', url: mediaSource === 'stream' ? trimmed : '',
    });
  };

  return (
    <Sheet
      open
      placement="center"
      title={i18n._('Camera settings')}
      hideClose
      onClose={onClose}
      data-testid="tablet-camera-settings-sheet"
      footer={(
        <>
          <TouchButton fullWidth data-testid="tablet-camera-settings-cancel" onClick={onClose}>{i18n._('Cancel')}</TouchButton>
          <TouchButton
            fullWidth variant="primary" disabled={!canSave} data-testid="tablet-camera-settings-save"
            onClick={save}
          >
            {i18n._('Save')}
          </TouchButton>
        </>
      )}
    >
      <form
        className={styles.form} noValidate
        onSubmit={(event) => { event.preventDefault(); save(); }}
      >
        <div className={styles.field}>
          <span className={styles.label}>{i18n._('Source')}</span>
          <SegmentedControl<SourceOrigin>
            aria-label={i18n._('Source')}
            data-testid="tablet-camera-settings-origin"
            value={origin}
            onChange={setOrigin}
            options={[
              { value: 'desktop', label: i18n._('Desktop setting'), testId: 'tablet-camera-settings-origin-desktop' },
              { value: 'tablet', label: i18n._('This tablet'), testId: 'tablet-camera-settings-origin-tablet' },
            ]}
          />
        </div>

        {origin === 'desktop' && (
          <p className={styles.note} data-testid="tablet-camera-settings-desktop">{describeDesktop(desktop)}</p>
        )}

        {origin === 'tablet' && (
          <>
            {canUseLocal && (
              <SegmentedControl<MediaSource>
                aria-label={i18n._('Camera type')}
                data-testid="tablet-camera-settings-type"
                value={mediaSource}
                onChange={setMediaSource}
                options={[
                  { value: 'stream', label: i18n._('Stream URL'), testId: 'tablet-camera-settings-type-stream' },
                  { value: 'local', label: i18n._('Camera of this tablet'), testId: 'tablet-camera-settings-type-local' },
                ]}
              />
            )}
            {mediaSource === 'stream' && (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="tablet-camera-url">{i18n._('Stream address')}</label>
                <input
                  id="tablet-camera-url"
                  type="url"
                  inputMode="url"
                  enterKeyHint="done"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className={styles.input}
                  placeholder="http://192.168.1.50:8080/?action=stream"
                  data-testid="tablet-camera-settings-url"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
                />
              </div>
            )}
            {mediaSource === 'local' && canUseLocal && (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="tablet-camera-device">{i18n._('Camera')}</label>
                <select
                  id="tablet-camera-device"
                  className={styles.input}
                  data-testid="tablet-camera-settings-device"
                  value={deviceId}
                  onChange={(event) => setDeviceId(event.target.value)}
                >
                  <option value="">{i18n._('Default camera')}</option>
                  {devices.map((device, index) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || i18n._('Camera {{- number}}', { number: index + 1 })}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}
        <button type="submit" hidden tabIndex={-1} aria-hidden="true" />
      </form>
    </Sheet>
  );
};

const CameraSettingsSheet = ({ open, ...rest }: CameraSettingsSheetProps) => (
  open ? <CameraSettingsForm {...rest} /> : null
);

export default CameraSettingsSheet;
