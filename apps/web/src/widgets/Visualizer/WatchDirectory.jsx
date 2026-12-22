import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import api from 'app/api';
import Modal from 'app/components/Modal';
import Space from 'app/components/Space';
import { formatDateTime } from 'app/lib/datetime';
import controller from 'app/lib/controller';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import { formatBytes } from 'app/lib/numeral';
import { filterFiles } from 'app/lib/server-files';
import rowStyles from './renderer.styl';
import styles from './watch-directory.styl';

// "Server files": the files stored in the server's file folder (the watch
// directory). Load only — files are added through the upload button.
class WatchDirectory extends PureComponent {
    static propTypes = {
      state: PropTypes.object,
      actions: PropTypes.object
    };

    state = {
      files: [],
      query: '',
      selected: null,
      refreshing: false,
      failed: false
    };

    componentDidMount() {
      this.mounted = true;
      this.loadFiles();
      // The modal moves focus on mount; focus the filter field after it settled
      this.focusTimer = setTimeout(() => this.filterInput && this.filterInput.focus(), 0);
      controller.addListener('watchdir:change', this.handleWatchDirChange);
    }

    componentWillUnmount() {
      this.mounted = false;
      clearTimeout(this.watchDirChangeTimer);
      clearTimeout(this.focusTimer);
      controller.removeListener('watchdir:change', this.handleWatchDirChange);
    }

    loadFiles() {
      this.setState({ refreshing: true });

      api.watch.getFiles()
        .then((res) => {
          if (this.mounted) {
            this.setState({ files: res.body.files || [], failed: false });
          }
        })
        .catch((res) => {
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

    handleWatchDirChange = () => {
      // Coalesce bursts of file system events before refreshing
      clearTimeout(this.watchDirChangeTimer);
      this.watchDirChangeTimer = setTimeout(() => {
        this.loadFiles();
      }, 200);
    };

    load = (name) => {
      const { actions } = this.props;
      actions.loadFile(name);
      actions.closeModal();
    };

    handleKeyDown = (event) => {
      const visible = filterFiles(this.state.files, this.state.query);
      const index = visible.findIndex((file) => file.name === this.state.selected);

      if (event.key === 'Enter' && this.state.selected) {
        event.preventDefault();
        this.load(this.state.selected);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next = visible[Math.max(0, Math.min(visible.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))];
        if (next) {
          this.setState({ selected: next.name });
        }
      }
    };

    render() {
      const { actions } = this.props;
      const { files, query, selected, refreshing, failed } = this.state;
      const visible = filterFiles(files, query);
      const canLoad = visible.some((file) => file.name === selected);

      return (
        <Modal disableOverlay size="md" style={{ width: '80vw' }} onClose={actions.closeModal}>
          <Modal.Header>
            <Modal.Title>{i18n._('Server files')}</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            <div className={styles.toolbar}>
              <input
                type="search"
                className="form-control"
                ref={(node) => {
                  this.filterInput = node;
                }}
                placeholder={i18n._('Filter by name')}
                aria-label={i18n._('Filter by name')}
                value={query}
                onChange={(event) => this.setState({ query: event.target.value })}
                onKeyDown={this.handleKeyDown}
              />
              <button
                type="button"
                className="btn btn-default"
                style={{ marginLeft: 8 }}
                title={i18n._('Refresh')}
                aria-label={i18n._('Refresh')}
                onClick={() => this.loadFiles()}
              >
                <i aria-hidden="true" className={classNames('fa fa-refresh', { 'fa-spin': refreshing })} />
              </button>
            </div>
            <div className={styles.list} data-testid="server-files">
              <table style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th style={{ paddingLeft: 20 }}>{i18n._('Name')}</th>
                    <th>{i18n._('Date modified')}</th>
                    <th>{i18n._('Size')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((file) => (
                    <tr
                      key={file.name}
                      data-name={file.name}
                      className={classNames(rowStyles.treeNode, { [rowStyles.selected]: file.name === selected })}
                      onClick={() => this.setState({ selected: file.name })}
                      onDoubleClick={() => this.load(file.name)}
                    >
                      <td className={classNames(rowStyles.treeNodeColumn, styles.nameCell)} title={file.name}>
                        <i aria-hidden="true" className="fa fa-file-o" />
                        <Space width="8" />
                        {file.name}
                      </td>
                      <td className={classNames(rowStyles.treeNodeColumn, 'text-nowrap')}>
                        {formatDateTime(file.mtime)}
                      </td>
                      <td className={classNames(rowStyles.treeNodeColumn, 'text-nowrap')}>
                        {formatBytes(file.size, 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {visible.length === 0 && (
                <div className={styles.empty}>
                  {failed && i18n._('The file list could not be loaded.')}
                  {!failed && files.length === 0 && i18n._('No files yet. Files you upload are stored here.')}
                  {!failed && files.length > 0 && i18n._('No files match the filter.')}
                </div>
              )}
            </div>
          </Modal.Body>
          <Modal.Footer>
            <button
              type="button"
              className="btn btn-default"
              onClick={actions.closeModal}
            >
              {i18n._('Cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => this.load(selected)}
              disabled={!canLoad}
            >
              {i18n._('Load G-code')}
            </button>
          </Modal.Footer>
        </Modal>
      );
    }
}

export default WatchDirectory;
