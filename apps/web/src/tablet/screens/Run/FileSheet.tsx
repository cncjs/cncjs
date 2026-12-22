import React from 'react';
import api from 'app/api';
import controller from 'app/lib/controller';
import { formatDateTime } from 'app/lib/datetime';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import { formatBytes } from 'app/lib/numeral';
import { filterFiles, type ServerFileEntry } from 'app/lib/server-files';
import cx from '../../lib/cx';
import { Icon, InlineMessage, Sheet, TouchButton } from '../../ui';
import { UPLOAD_EXTENSIONS } from './lib/duplicateFlow';
import {
  PAGE_SIZE, pickSort, readRecent, readSortOrder, recentFiles, rememberRecent, sortFiles, writeSortOrder,
  type SortKey, type SortOrder
} from './lib/fileList';
import styles from './FileSheet.styl';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Load a file of the server folder (watchdir:load). */
  onLoadServerFile: (name: string) => void;
  /** Save the picked device file to the server folder, then load it. */
  onUpload: (file: File) => void;
  /** The currently loaded program, marked in the list. */
  currentName: string;
}

interface State {
  files: ServerFileEntry[];
  query: string;
  refreshing: boolean;
  failed: boolean;
  order: SortOrder;
  /** Recently opened names of this device, newest first. */
  recent: string[];
  /** How many rows of the list are rendered (grows by PAGE_SIZE per "Show more"). */
  shown: number;
  /** The search field has focus: the on-screen keyboard is up, so the footer makes room. */
  typing: boolean;
}

const SORT_KEYS: Array<{ key: SortKey; label: () => string }> = [
  { key: 'date', label: () => i18n._('Date') },
  { key: 'name', label: () => i18n._('Name') },
  { key: 'size', label: () => i18n._('Size') },
];

/**
 * "Open" sheet: the server file folder (F1) as big tappable rows plus a button that uploads a file from this device.
 * The list is fetched whenever the sheet opens and refreshed on `watchdir:change`.
 */
class FileSheet extends React.Component<Props, State> {
  state: State = {
    files: [], query: '', refreshing: false, failed: false,
    order: readSortOrder(), recent: readRecent(), shown: PAGE_SIZE, typing: false
  };

  private mounted = false;

  private changeTimer: ReturnType<typeof setTimeout> | undefined;

  private input = React.createRef<HTMLInputElement>();

  componentDidMount() {
    this.mounted = true;
    controller.addListener('watchdir:change', this.handleChange);
    if (this.props.open) {
      this.load();
    }
  }

  componentDidUpdate(prev: Props) {
    if (this.props.open && !prev.open) {
      this.setState({ query: '', shown: PAGE_SIZE, typing: false, recent: readRecent(), order: readSortOrder() });
      this.load();
    }
  }

  componentWillUnmount() {
    this.mounted = false;
    clearTimeout(this.changeTimer);
    controller.removeListener('watchdir:change', this.handleChange);
  }

  private handleChange = () => {
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => {
      if (this.props.open) {
        this.load();
      }
    }, 200);
  };

  private load() {
    this.setState({ refreshing: true });
    api.watch.getFiles()
      .then((res: { body?: { files?: ServerFileEntry[] } }) => {
        if (this.mounted) {
          this.setState({ files: (res.body && res.body.files) || [], failed: false });
        }
      })
      .catch((res: unknown) => {
        log.error('Failed to list the server files:', res);
        if (this.mounted) {
          this.setState({ failed: true });
        }
      })
      .then(() => {
        if (this.mounted) {
          this.setState({ refreshing: false });
        }
      });
  }

  private handlePick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files && input.files[0];
    if (file) {
      this.props.onUpload(file);
    }
    input.value = ''; // picking the same file again must fire change again
  };

  private handleSort = (key: SortKey) => {
    const order = pickSort(this.state.order, key);
    writeSortOrder(order);
    this.setState({ order, shown: PAGE_SIZE });
  };

  private handleQuery = (event: React.ChangeEvent<HTMLInputElement>) => {
    this.setState({ query: event.target.value, shown: PAGE_SIZE });
  };

  private handleSearchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.currentTarget.blur(); // "Done" on the on-screen keyboard: close it and show the list again
    }
  };

  private pick = (name: string) => {
    rememberRecent(name);
    this.props.onLoadServerFile(name);
  };

  private renderRow(file: ServerFileEntry, testId: string) {
    const { currentName } = this.props;
    const current = file.name === currentName;
    return (
      <button
        type="button"
        key={file.name}
        aria-current={current ? 'true' : undefined}
        className={cx(styles.row, { [styles.current]: current })}
        data-testid={testId}
        data-name={file.name}
        onClick={() => this.pick(file.name)}
      >
        <span className={styles.main}>
          <span className={styles.name}>{file.name}</span>
          <span className={styles.meta}>{formatDateTime(file.mtime)}</span>
        </span>
        <span className={styles.size}>{formatBytes(file.size, 0)}</span>
        {current && <span className={styles.mark}><Icon name="check" size={22} /></span>}
      </button>
    );
  }

  render() {
    const { open, onClose } = this.props;
    const { files, query, refreshing, failed, order, recent, shown, typing } = this.state;
    const matches = sortFiles(filterFiles(files, query), order);
    const visible = matches.slice(0, shown);
    const searching = query.trim() !== '';
    const recents = searching ? [] : recentFiles(files, recent);

    return (
      <Sheet
        open={open}
        onClose={onClose}
        title={i18n._('Open G-code')}
        data-testid="tablet-run-file-sheet"
        footer={typing ? null : (
          <>
            <input
              ref={this.input}
              type="file"
              className={styles.hiddenInput}
              accept={UPLOAD_EXTENSIONS.join(',')}
              tabIndex={-1}
              aria-hidden="true"
              data-testid="tablet-run-upload-input"
              onChange={this.handlePick}
            />
            <TouchButton
              size="lg" fullWidth variant="primary"
              icon="plug"
              data-testid="tablet-run-upload"
              onClick={() => this.input.current && this.input.current.click()}
            >
              {i18n._('Upload from this device')}
            </TouchButton>
          </>
        )}
      >
        <div className={styles.toolbar}>
          <input
            type="search"
            enterKeyHint="search"
            className={styles.filter}
            placeholder={i18n._('Filter by name')}
            aria-label={i18n._('Filter by name')}
            value={query}
            data-testid="tablet-run-file-filter"
            onChange={this.handleQuery}
            onKeyDown={this.handleSearchKey}
            onFocus={() => this.setState({ typing: true })}
            // the sheet focuses the field when it opens; a tap on a focused field raises the keyboard without a focus event
            onClick={() => this.setState({ typing: true })}
            onBlur={() => this.setState({ typing: false })}
          />
          <div className={styles.sorts} role="group" aria-label={i18n._('Sort by')} data-testid="tablet-run-file-sort">
            {SORT_KEYS.map(({ key, label }) => {
              const active = order.key === key;
              return (
                <TouchButton
                  key={key}
                  variant="secondary" pressed={active}
                  data-testid={`tablet-run-file-sort-${key}`}
                  data-dir={active ? order.dir : undefined}
                  onClick={() => this.handleSort(key)}
                >
                  {label()}{active ? (order.dir === 'asc' ? ' \u2191' : ' \u2193') : ''}
                </TouchButton>
              );
            })}
          </div>
          <TouchButton
            variant="secondary" icon="refresh"
            aria-label={i18n._('Refresh')}
            data-testid="tablet-run-file-refresh"
            onClick={() => this.load()}
          />
        </div>
        {recents.length > 0 && (
          <section className={styles.section} aria-label={i18n._('Recently used')} data-testid="tablet-run-file-recent">
            <h3 className={styles.heading}>{i18n._('Recently used')}</h3>
            <div className={styles.list}>
              {recents.map((file) => this.renderRow(file, 'tablet-run-file-recent-row'))}
            </div>
          </section>
        )}
        {recents.length > 0 && matches.length > 0 && (
          <h3 className={styles.heading}>{i18n._('All files')}</h3>
        )}
        <div
          className={styles.list} data-testid="tablet-run-file-list"
          data-refreshing={refreshing ? 'true' : 'false'}
          data-total={matches.length}
        >
          {visible.map((file) => this.renderRow(file, 'tablet-run-file-row'))}
          {matches.length > visible.length && (
            <TouchButton
              size="lg" variant="secondary" fullWidth
              data-testid="tablet-run-file-more"
              onClick={() => this.setState({ shown: shown + PAGE_SIZE })}
            >
              {i18n._('Show more ({{- left}} left)', { left: matches.length - visible.length })}
            </TouchButton>
          )}
          {visible.length === 0 && (
            <InlineMessage tone={failed ? 'danger' : 'info'} data-testid="tablet-run-file-empty">
              {failed && i18n._('The file list could not be loaded.')}
              {!failed && files.length === 0 && i18n._('No files yet. Files you upload are stored here.')}
              {!failed && files.length > 0 && i18n._('No files match the filter.')}
            </InlineMessage>
          )}
        </div>
        {files.length > 0 && (
          <div className={styles.count} data-testid="tablet-run-file-count">
            {searching
              ? i18n._('{{- shown}} of {{- total}} files', { shown: matches.length, total: files.length })
              : i18n._('{{- total}} files', { total: files.length })}
          </div>
        )}
      </Sheet>
    );
  }
}

export default FileSheet;
