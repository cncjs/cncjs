import events from 'events';
import fs from 'fs';
import path from 'path';
import _ from 'lodash';
import chalk from 'chalk';
import logger from '../../lib/logger';
import x from '../../lib/json-stringify';

const log = logger('service:configstore');

const defaultState = { // default state
  allowAnonymousUsageDataCollection: false,
  checkForUpdates: true,
  controller: {
    exception: {
      ignoreErrors: false
    }
  }
};

class ConfigStore extends events.EventEmitter {
    file = '';

    config = {};

    watcher = null;

    // Content of the last file this process wrote, used to recognise (and not
    // reload) the watcher event our own write triggers.
    lastWritten = null;

    // Coalesce bursts of watcher events into one reload.
    watchDebounceMs = 100;

    watchTimer = null;

    // @param {string} file The path to a filename.
    // @return {object} The config object.
    load(file) {
      this.file = file;
      this.reload();
      this.emit('load', this.config); // emit load event

      if (this.watcher) {
        // Stop watching for changes
        this.watcher.close();
        this.watcher = null;
      }
      if (this.watchTimer) {
        clearTimeout(this.watchTimer);
        this.watchTimer = null;
      }

      try {
        if (!fs.existsSync(this.file)) {
          const content = JSON.stringify({});
          fs.writeFileSync(this.file, content, 'utf8');
        }

        this.watcher = fs.watchFile(this.file, (curr, prev) => {
          log.debug(`fs.watchFile(curr=${x(curr)}, prev=${x(prev)})`);

          if (curr?.mtimeMs !== prev?.mtimeMs) {
            this.scheduleFileChange();
          }
        });
      } catch (err) {
        log.error(err);
        this.emit('error', err); // emit error event
      }

      return this.config;
    }

    reload() {
      try {
        if (fs.existsSync(this.file)) {
          this.config = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        }
      } catch (err) {
        err.fileName = this.file;
        log.error(`Unable to load data from ${chalk.yellow(JSON.stringify(this.file))}: err=${err}`);
        this.emit('error', err); // emit error event
        return false;
      }

      if (!_.isPlainObject(this.config)) {
        log.error(`"${this.file}" does not contain valid JSON`);
        this.config = {};
      }

      this.config.state = {
        ...defaultState,
        ...this.config.state
      };

      this.lastWritten = null; // memory now mirrors whatever is on disk

      // Keep reload read-only; the next settings save persists the migrated key.
      if (this.has('state.theme')) {
        if (!this.has('state.colorMode')) {
          this.config.state.colorMode = this.config.state.theme;
        }
        delete this.config.state.theme;
      }

      return true;
    }

    scheduleFileChange() {
      if (this.watchTimer) {
        clearTimeout(this.watchTimer);
      }
      this.watchTimer = setTimeout(() => {
        this.watchTimer = null;
        this.handleFileChange();
      }, this.watchDebounceMs);
      this.watchTimer.unref && this.watchTimer.unref();
    }

    handleFileChange() {
      let content = null;
      try {
        content = fs.readFileSync(this.file, 'utf8');
      } catch (err) {
        // fall through to reload() which reports the error
      }

      if (content !== null && content === this.lastWritten) {
        // Our own write: memory is already up to date, so skip the reload.
        // Still emit `change` so connected clients refresh as before.
        log.debug(`"${this.file}" was written by this process`);
        this.emit('change', this.config);
        return;
      }

      log.info(`"${this.file}" has been changed`);
      const ok = this.reload();
      ok && this.emit('change', this.config); // it is ok to emit change event
    }

    // Write atomically: a temp file in the same directory (same filesystem, so
    // rename is atomic) replaces the config, so a crash or a concurrent reader
    // never sees a truncated file.
    sync() {
      let temp = null;
      try {
        const content = JSON.stringify(this.config, null, 4);

        // Write through a symlinked config instead of replacing the link
        let target = this.file;
        try {
          target = fs.realpathSync(this.file);
        } catch (e) {
          // does not exist yet
        }

        temp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
        let mode;
        try {
          mode = fs.statSync(target).mode & 0o777; // eslint-disable-line no-bitwise
        } catch (e) {
          // new file: default mode
        }
        fs.writeFileSync(temp, content, { encoding: 'utf8', mode });
        fs.renameSync(temp, target);
        temp = null;
        this.lastWritten = content;
      } catch (err) {
        if (temp) {
          try {
            fs.unlinkSync(temp);
          } catch (e) {
            // ignore
          }
        }
        log.error(`Unable to write data to "${this.file}"`);
        this.emit('error', err); // emit error event
        return false;
      }

      return true;
    }

    has(key) {
      return _.has(this.config, key);
    }

    get(key, defaultValue) {
      if (!this.config) {
        this.reload();
      }

      return (key !== undefined)
        ? _.get(this.config, key, defaultValue)
        : this.config;
    }

    set(key, value, options) {
      const { silent = false } = { ...options };

      if (key === undefined) {
        return;
      }

      const ok = this.reload(); // reload before making changes
      _.set(this.config, key, value);
      ok && !silent && this.sync(); // it is ok to write
    }

    unset(key) {
      if (key === undefined) {
        return;
      }

      const ok = this.reload(); // reload before making changes
      _.unset(this.config, key);
      ok && this.sync(); // it is ok to write
    }
}

const configstore = new ConfigStore();

export default configstore;
