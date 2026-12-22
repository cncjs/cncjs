import React from 'react';
import i18n from 'app/lib/i18n';
import classNames from '../lib/cx';
import { Icon } from '../ui';
import type { Orientation, ScreenDefinition, ScreenId } from '../screens/types';
import styles from './NavRail.styl';

interface NavRailProps {
  screens: ReadonlyArray<ScreenDefinition>;
  active: ScreenId;
  orientation: Orientation;
  onSelect: (id: ScreenId) => void;
  /** Pinned to the bottom of the rail (portrait: Feed Hold / Reset). */
  children?: React.ReactNode;
}

/** Left navigation rail: logo tile, one 72 px tab per screen (icon above label), room for pinned controls below. */
const NavRail = ({ screens, active, orientation, onSelect, children }: NavRailProps) => (
  <nav
    className={classNames(styles.rail, orientation === 'landscape' ? styles.landscape : styles.portrait)}
    aria-label={i18n._('Screens')}
  >
    <div className={styles.logo} aria-hidden="true">CNC</div>
    <div
      className={styles.tabs} role="tablist" aria-orientation="vertical"
      aria-label={i18n._('Screens')}
    >
      {screens.map((screen) => {
        const selected = screen.id === active;
        return (
          <button
            key={screen.id}
            type="button"
            role="tab"
            aria-selected={selected}
            className={classNames(styles.tab, { [styles.selected]: selected, [styles.end]: screen.placement === 'end' })}
            data-testid={`tablet-shell-tab-${screen.id}`}
            onClick={() => onSelect(screen.id)}
          >
            <Icon name={screen.icon} size={26} />
            <span className={classNames(styles.label, { [styles.long]: screen.label().length > 10 })}>{screen.label()}</span>
          </button>
        );
      })}
    </div>
    {children && <div className={styles.footer}>{children}</div>}
  </nav>
);

export default NavRail;
