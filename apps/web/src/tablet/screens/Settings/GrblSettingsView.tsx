import React, { useEffect, useMemo, useRef, useState } from 'react';
import i18next from 'i18next';
import i18n from 'app/lib/i18n';
import { typedController } from 'app/lib/controller';
import { TABLET_CONTROLLER } from '../../lib/stateTone';
import {
  AxisBadge, Card, Icon, InlineMessage, TouchButton,
} from '../../ui';
import { editBlock } from './grblEdit';
import SettingEditDialog, { blockText } from './SettingEditDialog';
import {
  GROUP_LABELS, buildRows, filterRows, groupRows, languageOf, type GroupId, type SettingRow,
} from './grblSettings';
import styles from './index.styl';

export interface GrblSettingsViewProps {
  raw: Record<string, string> | null;
  isOpen: boolean;
  controllerType: string;
  activeState: string;
  workflowState: string;
  isActive: boolean;
}

const REFRESH_FEEDBACK_MS = 1200;
const AXIS_GROUPS: Partial<Record<GroupId, 'x' | 'y' | 'z'>> = { x: 'x', y: 'y', z: 'z' };

/** `$$` is only sent while the machine is Idle and no program runs (a settings dump in a job would corrupt its ok count). */
export const canRefresh = (props: Pick<GrblSettingsViewProps, 'isOpen' | 'controllerType' | 'activeState' | 'workflowState'>): boolean => (
  props.isOpen && props.controllerType === TABLET_CONTROLLER && props.activeState === 'Idle' && props.workflowState === 'idle'
);

interface SettingRowViewProps {
  row: SettingRow;
  lang: 'en' | 'de';
  editable: boolean;
  onEdit: (id: number) => void;
}

const SettingRowView = ({ row, lang, editable, onEdit }: SettingRowViewProps) => (
  <li className={styles.setting} data-testid={`tablet-settings-row-${row.id}`}>
    <button
      type="button"
      className={styles.settingButton}
      aria-disabled={!editable}
      aria-label={i18n._('Edit {{- key}}', { key: row.key })}
      data-testid={`tablet-settings-edit-${row.id}`}
      onClick={() => editable && onEdit(row.id)}
    >
      <span className={styles.settingKey}>{row.key}</span>
      <div className={styles.settingText}>
        <span className={styles.settingName}>{row.def ? row.def.name[lang] : i18n._('Unknown setting')}</span>
        {row.def && <span className={styles.settingDesc}>{row.def.description[lang]}</span>}
      </div>
      <div className={styles.settingValue}>
        <span className={styles.value} data-testid={`tablet-settings-value-${row.id}`}>{row.value}</span>
        {row.def && row.def.unit && <span className={styles.unit}>{row.def.unit}</span>}
        {row.reading && <span className={styles.reading}>{row.reading}</span>}
      </div>
      <Icon name="edit" size={20} className={styles.editIcon} />
    </button>
  </li>
);

/** List of the Grbl `$$` settings from the machine store: grouped, searchable, with a refresh key; a tap opens the editor. */
const GrblSettingsView = (props: GrblSettingsViewProps) => {
  const { raw, isActive } = props;
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lang = languageOf(i18next.language);

  useEffect(() => () => {
    if (timer.current) {
      clearTimeout(timer.current);
    }
  }, []);

  const rows = useMemo(
    () => buildRows(raw, { on: i18n._('On'), off: i18n._('Off'), none: i18n._('None') }),
    [raw],
  );
  const shown = useMemo(() => filterRows(rows, query), [rows, query]);
  const groups = useMemo(() => groupRows(shown), [shown]);
  const allowed = canRefresh(props);
  const gate = {
    isOpen: props.isOpen, controllerType: props.controllerType, activeState: props.activeState, workflowState: props.workflowState,
  };
  const block = editBlock(gate);
  const editRow = editId === null ? null : rows.find((row) => row.id === editId) || null;

  const refresh = () => {
    // Checked again here, not only when rendering.
    if (!allowed) {
      return;
    }
    typedController.writeln('$$');
    setRefreshing(true);
    if (timer.current) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => setRefreshing(false), REFRESH_FEEDBACK_MS);
  };

  let notice: React.ReactNode = null;
  if (!props.isOpen) {
    notice = i18n._('Not connected. Use the connection chip in the status bar.');
  } else if (props.controllerType !== TABLET_CONTROLLER) {
    notice = i18n._('Settings need a Grbl controller, this one is {{- type}}.', { type: props.controllerType });
  } else if (rows.length === 0) {
    notice = i18n._('No settings received yet. Refresh asks the controller for them.');
  }

  return (
    <div className={styles.grbl} data-testid="tablet-settings-grbl" data-active={isActive}>
      <div className={styles.toolbar}>
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          className={styles.search}
          placeholder={i18n._('Search by number, name or word')}
          aria-label={i18n._('Search settings')}
          data-testid="tablet-settings-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <TouchButton
          icon="refresh"
          disabled={!allowed}
          aria-label={i18n._('Refresh settings')}
          data-testid="tablet-settings-refresh"
          onClick={refresh}
        >
          {refreshing ? i18n._('Asking') : i18n._('Refresh')}
        </TouchButton>
      </div>
      <p className={styles.count} data-testid="tablet-settings-count" aria-live="polite">
        {i18n._('{{- shown}} of {{- total}} settings. Tap one to change it.', { shown: shown.length, total: rows.length })}
      </p>
      {notice && <InlineMessage tone="info" data-testid="tablet-settings-notice">{notice}</InlineMessage>}
      {!notice && shown.length === 0 && (
        <InlineMessage tone="info" data-testid="tablet-settings-empty">
          {i18n._('Nothing matches "{{- query}}".', { query })}
        </InlineMessage>
      )}
      {!allowed && props.isOpen && props.controllerType === TABLET_CONTROLLER && (
        <p className={styles.hint} data-testid="tablet-settings-refresh-hint">
          {i18n._('Refresh works while the machine is Idle.')}
        </p>
      )}
      {block && props.isOpen && props.controllerType === TABLET_CONTROLLER && rows.length > 0 && (
        <p className={styles.hint} data-testid="tablet-settings-edit-disabled">{blockText(block, props.activeState)}</p>
      )}
      {groups.map((group) => {
        const axis = AXIS_GROUPS[group.id];
        return (
          <Card
            key={group.id} className={styles.group} tone="raised"
            aria-label={GROUP_LABELS[group.id][lang]} data-testid={`tablet-settings-group-${group.id}`}
          >
            <h3 className={styles.groupTitle}>
              {axis && <AxisBadge axis={axis} />}
              <span>{GROUP_LABELS[group.id][lang]}</span>
            </h3>
            <ul className={styles.settingList}>
              {group.rows.map((row) => <SettingRowView key={row.id} row={row} lang={lang} editable={block === null} onEdit={setEditId} />)}
            </ul>
          </Card>
        );
      })}
      {editRow && <SettingEditDialog row={editRow} lang={lang} gate={gate} onClose={() => setEditId(null)} />}
    </div>
  );
};

export default GrblSettingsView;
