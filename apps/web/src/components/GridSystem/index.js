import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import './grid-system.css';

// Local replacement for `@trendmicro/react-grid-system`: Provider, Container, Row and Col with the
// same props and the same "floats" / "flexbox" layouts.
const cls = (name) => `grid-system---${name}---x`;

const LAYOUT_FLEXBOX = 'flexbox';
const LAYOUT_FLOATS = 'floats';
const LAYOUTS = [LAYOUT_FLEXBOX, LAYOUT_FLOATS];
const SCREEN_CLASSES = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl'];
const DEFAULT_BREAKPOINTS = [576, 768, 992, 1200, 0];
const DEFAULT_CONTAINER_WIDTHS = [540, 720, 960, 1140, 0];
const DEFAULT_COLUMNS = 12;
const DEFAULT_GUTTER_WIDTH = 30;
const DEFAULT_LAYOUT = LAYOUT_FLOATS;

const GridContext = createContext({});

const getScreenClass = (breakpoints) => {
  const list = (Array.isArray(breakpoints) && breakpoints.length > 0) ? breakpoints : DEFAULT_BREAKPOINTS;
  const viewportWidth = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : null;
  let screenClass = 'xs';
  ['sm', 'md', 'lg', 'xl', 'xxl'].forEach((name, index) => {
    if (list[index] && list[index] > 0 && viewportWidth >= list[index]) {
      screenClass = name;
    }
  });
  return screenClass;
};

// The current screen class (xs..xxl), updated while the window is being resized
const useScreenClass = (breakpoints, onChange) => {
  const [screenClass, setScreenClass] = useState(() => getScreenClass(breakpoints));

  useEffect(() => {
    let frame = null;
    const update = () => {
      frame = null;
      setScreenClass(getScreenClass(breakpoints));
    };
    const handleResize = () => {
      if (frame === null) {
        frame = window.requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, [breakpoints]);

  useEffect(() => {
    if (typeof onChange === 'function') {
      onChange({ screenClass });
    }
  }, [screenClass]); // eslint-disable-line react-hooks/exhaustive-deps

  return screenClass;
};

const resolveGrid = (context, props) => {
  const columns = (props.columns > 0) ? props.columns : ((context.columns > 0) ? context.columns : DEFAULT_COLUMNS);
  const gutterWidth = (props.gutterWidth >= 0) ? props.gutterWidth : ((context.gutterWidth >= 0) ? context.gutterWidth : DEFAULT_GUTTER_WIDTH);
  const layoutProp = props.layout || context.layout;
  const layout = (LAYOUTS.indexOf(layoutProp) >= 0) ? layoutProp : DEFAULT_LAYOUT;
  return { columns, gutterWidth, layout };
};

const Provider = ({
  breakpoints = DEFAULT_BREAKPOINTS,
  containerWidths = DEFAULT_CONTAINER_WIDTHS,
  columns = DEFAULT_COLUMNS,
  gutterWidth = DEFAULT_GUTTER_WIDTH,
  layout = DEFAULT_LAYOUT,
  children
}) => {
  const value = useMemo(() => ({
    breakpoints, containerWidths, columns, gutterWidth, layout
  }), [breakpoints, containerWidths, columns, gutterWidth, layout]);

  return <GridContext.Provider value={value}>{children}</GridContext.Provider>;
};

Provider.propTypes = {
  breakpoints: PropTypes.arrayOf(PropTypes.number),
  containerWidths: PropTypes.arrayOf(PropTypes.number),
  columns: PropTypes.number,
  gutterWidth: PropTypes.number,
  layout: PropTypes.oneOf(LAYOUTS)
};

const useChildContext = (context, grid) => useMemo(() => ({
  ...context,
  ...grid
}), [context, grid.columns, grid.gutterWidth, grid.layout]); // eslint-disable-line react-hooks/exhaustive-deps

const Container = ({
  fluid = false,
  xs = false,
  sm = false,
  md = false,
  lg = false,
  xl = false,
  xxl = false,
  columns,
  gutterWidth,
  layout,
  onResize,
  className,
  style,
  children,
  ...props
}) => {
  const context = useContext(GridContext);
  const grid = resolveGrid(context, { columns, gutterWidth, layout });
  const screenClass = useScreenClass(context.breakpoints, onResize);
  const childContext = useChildContext(context, grid);

  const containerStyle = {
    paddingLeft: grid.gutterWidth / 2,
    paddingRight: grid.gutterWidth / 2
  };

  if (!(fluid && (!sm && !md && !lg && !xl && !xxl))) {
    const widths = (Array.isArray(context.containerWidths) && context.containerWidths.length > 0)
      ? context.containerWidths
      : DEFAULT_CONTAINER_WIDTHS;
    if (screenClass === 'sm' && (widths[0] > 0) && (!sm && !xs)) {
      containerStyle.maxWidth = `${widths[0]}px`;
    }
    if (screenClass === 'md' && (widths[1] > 0) && !md) {
      containerStyle.maxWidth = `${widths[1]}px`;
    }
    if (screenClass === 'lg' && (widths[2] > 0) && !lg) {
      containerStyle.maxWidth = `${widths[2]}px`;
    }
    if (screenClass === 'xl' && (widths[3] > 0) && !xl) {
      containerStyle.maxWidth = `${widths[3]}px`;
    }
    if (screenClass === 'xxl' && (widths[4] > 0) && !xxl) {
      containerStyle.maxWidth = `${widths[4]}px`;
    }
  }

  return (
    <GridContext.Provider value={childContext}>
      <div
        {...props}
        className={classNames(className, {
          [cls('flexbox-container')]: grid.layout === LAYOUT_FLEXBOX,
          [cls('floats-container')]: grid.layout === LAYOUT_FLOATS
        })}
        style={{ ...containerStyle, ...style }}
      >
        {children}
      </div>
    </GridContext.Provider>
  );
};

Container.propTypes = {
  fluid: PropTypes.bool,
  xs: PropTypes.bool,
  sm: PropTypes.bool,
  md: PropTypes.bool,
  lg: PropTypes.bool,
  xl: PropTypes.bool,
  xxl: PropTypes.bool,
  columns: PropTypes.number,
  gutterWidth: PropTypes.number,
  layout: PropTypes.oneOf(LAYOUTS),
  onResize: PropTypes.func
};

const Row = ({
  columns,
  gutterWidth,
  layout,
  className,
  style,
  children,
  ...props
}) => {
  const context = useContext(GridContext);
  const grid = resolveGrid(context, { columns, gutterWidth, layout });
  const childContext = useChildContext(context, grid);

  return (
    <GridContext.Provider value={childContext}>
      <div
        {...props}
        className={classNames(className, {
          [cls('flexbox-row')]: grid.layout === LAYOUT_FLEXBOX,
          [cls('floats-row')]: grid.layout === LAYOUT_FLOATS
        })}
        style={{
          marginLeft: -(grid.gutterWidth / 2),
          marginRight: -(grid.gutterWidth / 2),
          ...style
        }}
      >
        {children}
      </div>
    </GridContext.Provider>
  );
};

Row.propTypes = {
  columns: PropTypes.number,
  gutterWidth: PropTypes.number,
  layout: PropTypes.oneOf(LAYOUTS)
};

// `width` in columns -> CSS percentage
const getWidth = (width, columns = DEFAULT_COLUMNS) => {
  if (width === 'auto') {
    return width;
  }
  const value = parseInt(width, 10);
  if (Number.isNaN(value)) {
    return undefined;
  }
  const total = (Math.floor(columns) > 0) ? Math.floor(columns) : DEFAULT_COLUMNS;
  const colWidth = Math.max(0, Math.min(total, value));
  if (colWidth === total) {
    return '100%';
  }
  return `${((100 / total) * colWidth).toFixed(8) * 1}%`;
};

const sizePropType = PropTypes.oneOfType([PropTypes.bool, PropTypes.number, PropTypes.string]);
const offsetPropType = PropTypes.shape({
  xs: PropTypes.number,
  sm: PropTypes.number,
  md: PropTypes.number,
  lg: PropTypes.number,
  xl: PropTypes.number,
  xxl: PropTypes.number
});

const Col = ({
  width,
  xs,
  sm,
  md,
  lg,
  xl,
  xxl,
  offset = {},
  pull = {},
  push = {},
  className,
  style,
  children,
  ...props
}) => {
  const context = useContext(GridContext);
  const { columns, gutterWidth, layout } = resolveGrid(context, {});
  const screenClass = useScreenClass(context.breakpoints);
  const sizes = { xs, sm, md, lg, xl, xxl };
  const colStyle = {
    paddingLeft: gutterWidth / 2,
    paddingRight: gutterWidth / 2
  };

  if (layout === LAYOUT_FLEXBOX) {
    colStyle.flexShrink = 0;
    if (width) {
      if (width === 'auto') {
        colStyle.flexBasis = 'auto';
        colStyle.flexGrow = 0;
        colStyle.width = 'auto';
        colStyle.maxWidth = 'none';
      } else {
        colStyle.flexBasis = getWidth(width, columns) || colStyle.flexBasis;
        colStyle.maxWidth = getWidth(width, columns) || colStyle.maxWidth;
      }
    }
  } else if (width) {
    colStyle.width = getWidth(width, columns) || colStyle.width;
  }

  SCREEN_CLASSES.forEach((size, index) => {
    if (SCREEN_CLASSES.indexOf(screenClass) < index) {
      return;
    }
    if (layout === LAYOUT_FLEXBOX) {
      if (sizes[size] === true) {
        colStyle.flexBasis = 0;
        colStyle.flexGrow = 1;
      } else if (sizes[size] === 'auto') {
        colStyle.flexBasis = 'auto';
        colStyle.flexGrow = 0;
        colStyle.width = 'auto';
      } else {
        colStyle.flexBasis = getWidth(sizes[size], columns) || colStyle.flexBasis;
        colStyle.maxWidth = getWidth(sizes[size], columns) || colStyle.maxWidth;
      }
    } else {
      colStyle.width = getWidth(sizes[size], columns) || colStyle.width;
    }
    colStyle.marginLeft = getWidth(offset[size], columns) || colStyle.marginLeft;
    colStyle.left = getWidth(push[size], columns) || colStyle.left;
    colStyle.right = getWidth(pull[size], columns) || colStyle.right;
  });

  if (layout === LAYOUT_FLEXBOX) {
    const hasWidth = !!getWidth(width) || Object.keys(sizes).some((key) => sizes[key]);
    if (!hasWidth) {
      colStyle.flexBasis = 0;
      colStyle.flexGrow = 1;
      colStyle.maxWidth = '100%';
    }
  }

  return (
    <div
      {...props}
      className={classNames(className, {
        [cls('flexbox-col')]: layout === LAYOUT_FLEXBOX,
        [cls('floats-col')]: layout === LAYOUT_FLOATS
      })}
      style={{ ...colStyle, ...style }}
    >
      {children}
    </div>
  );
};

Col.propTypes = {
  width: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  xs: sizePropType,
  sm: sizePropType,
  md: sizePropType,
  lg: sizePropType,
  xl: sizePropType,
  xxl: sizePropType,
  offset: offsetPropType,
  pull: offsetPropType,
  push: offsetPropType
};

const FlexContainer = (props) => (
  <Container {...props} layout={LAYOUT_FLEXBOX} />
);

export { Provider, Container, Row, Col, FlexContainer };
