import React from 'react';
import classNames from '../lib/cx';
import styles from './Card.styl';

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  /** Element to render (default `section`). */
  as?: 'section' | 'div' | 'article' | 'aside';
  /** `md` (default) 20/22 px, `sm` 14 px, `none` for cards that lay out their own insides. */
  padding?: 'none' | 'sm' | 'md';
  /** Layered look: `raised` (default) is the gradient card of the mockup, `sunk` a recessed well, `flat` a plain surface. */
  tone?: 'raised' | 'sunk' | 'flat';
  'data-testid'?: string;
}

/** The Cockpit card: 26 px radius, a surface gradient that fades into the page glow, hairline edge, soft depth. */
const Card = ({ as = 'section', padding = 'md', tone = 'raised', className, children, ...rest }: CardProps) => {
  const Tag = as;
  return (
    <Tag className={classNames(styles.card, styles[tone], styles[`pad-${padding}`], className)} {...rest}>
      {children}
    </Tag>
  );
};

export default Card;
