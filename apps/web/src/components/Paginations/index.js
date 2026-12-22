/* eslint react/no-multi-comp: 0 */ // the wrapper replaces a multi-component library and keeps its module layout
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React, { PureComponent } from 'react';
import i18n from 'app/lib/i18n';
import Anchor from '../Anchor';
import './paginations.css';

// Local replacement for `@trendmicro/react-paginations` (TablePagination). The stylesheet keeps the
// library's `paginations---<name>---x` class names, which `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `paginations---${name}---x`;

const limit = (value, min, max) => Math.max(min, Math.min(max, value));

// <input> that is as wide as its content
class AutosizeInput extends PureComponent {
  static propTypes = {
    value: PropTypes.any,
    minWidth: PropTypes.number
  };

  static defaultProps = {
    minWidth: 1
  };

  state = {
    inputWidth: this.props.minWidth
  };

  input = null;

  sizer = null;

  componentDidMount() {
    const style = this.input && window.getComputedStyle(this.input);
    if (style && this.sizer) {
      ['fontSize', 'fontFamily', 'fontWeight', 'fontStyle', 'letterSpacing'].forEach((key) => {
        this.sizer.style[key] = style[key];
      });
    }
    this.updateInputWidth();
  }

  componentDidUpdate() {
    this.updateInputWidth();
  }

  updateInputWidth() {
    if (!this.sizer) {
      return;
    }
    const width = Math.max(this.sizer.scrollWidth + 2, this.props.minWidth);
    if (width !== this.state.inputWidth) {
      this.setState({ inputWidth: width });
    }
  }

  render() {
    const { minWidth, ...props } = this.props; // eslint-disable-line no-unused-vars
    const sizerValue = (props.value !== null && props.value !== undefined) ? props.value : '';

    return (
      <div style={{ display: 'inline-block' }}>
        <input
          {...props}
          ref={(node) => {
            this.input = node;
          }}
          style={{ width: `${this.state.inputWidth}px`, boxSizing: 'content-box' }}
        />
        <div
          ref={(node) => {
            this.sizer = node;
          }}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            visibility: 'hidden',
            height: 0,
            overflow: 'scroll',
            whiteSpace: 'pre'
          }}
        >
          {sizerValue}
        </div>
      </div>
    );
  }
}

class TablePagination extends PureComponent {
  static propTypes = {
    type: PropTypes.oneOf(['full', 'reduced', 'minor']),
    page: PropTypes.number,
    pageLength: PropTypes.number,
    pageLengthMenu: PropTypes.array,
    dropup: PropTypes.bool,
    totalRecords: PropTypes.number,
    onPageChange: PropTypes.func,
    prevPageRenderer: PropTypes.func,
    nextPageRenderer: PropTypes.func,
    pageRecordsRenderer: PropTypes.func,
    pageLengthRenderer: PropTypes.func
  };

  static defaultProps = {
    type: 'full',
    page: 1,
    pageLength: 10,
    pageLengthMenu: [10, 25, 50, 100],
    dropup: false,
    totalRecords: 0,
    onPageChange: () => {},
    prevPageRenderer: () => '‹',
    nextPageRenderer: () => '›',
    pageRecordsRenderer: ({ totalRecords, from, to }) => {
      if (totalRecords > 0) {
        return i18n._('Records: {{from}} - {{to}} / {{total}}', { from, to, total: totalRecords });
      }
      return i18n._('Records: {{total}}', { total: totalRecords });
    },
    pageLengthRenderer: ({ pageLength }) => (
      <span>
        {i18n._('{{pageLength}} per page', { pageLength })}
        <i className="caret" />
      </span>
    )
  };

  state = {
    shouldOpenDropdownMenu: false,
    page: this.props.page,
    prevPage: this.props.page
  };

  // Follow the `page` prop whenever it changes
  static getDerivedStateFromProps(props, state) {
    if (props.page !== state.prevPage) {
      return { page: Number(props.page), prevPage: props.page };
    }
    return null;
  }

  dropdown = null;

  setDropdown = (node) => {
    this.dropdown = node;
  };

  actions = {
    toggleDropdownMenu: () => {
      this.setState({ shouldOpenDropdownMenu: !this.state.shouldOpenDropdownMenu });
    },
    closeDropdownMenu: () => {
      this.setState({ shouldOpenDropdownMenu: false });
    },
    // Close the menu once the focus leaves the whole dropdown (toggle button and menu items)
    handleDropdownBlur: (event) => {
      if (this.dropdown && this.dropdown.contains(event.relatedTarget)) {
        return;
      }
      this.actions.closeDropdownMenu();
    },
    handleDropdownKeyDown: (event) => {
      if (event.key === 'Escape' && this.state.shouldOpenDropdownMenu) {
        event.stopPropagation();
        this.actions.closeDropdownMenu();
        const toggle = this.dropdown && this.dropdown.querySelector('button');
        if (toggle) {
          toggle.focus();
        }
      }
    },
    changePage: (options) => {
      const { totalRecords } = this.props;
      const {
        page = this.props.page,
        pageLength = this.props.pageLength
      } = { ...options };
      const pageMin = 1;
      const pageMax = Math.max(Math.ceil(totalRecords / pageLength), 1);

      this.props.onPageChange({
        page: limit(page, pageMin, pageMax),
        pageLength
      });
    },
    selectPageLength: (value, page, pageLength) => {
      this.actions.changePage({
        page: (value !== pageLength) ? 1 : page,
        pageLength: value
      });
      this.actions.closeDropdownMenu();
    }
  };

  render() {
    const {
      type,
      dropup,
      totalRecords = 0,
      pageLengthMenu,
      prevPageRenderer,
      nextPageRenderer,
      pageRecordsRenderer,
      pageLengthRenderer,
      className,
      page: pageProp, // eslint-disable-line no-unused-vars
      pageLength: pageLengthProp, // eslint-disable-line no-unused-vars
      onPageChange, // eslint-disable-line no-unused-vars
      ...props
    } = this.props;
    const pageLength = this.props.pageLength || pageLengthMenu[0] || 10;
    const totalPages = totalRecords > 0 ? Math.ceil(totalRecords / pageLength) : 1;
    const page = limit(this.props.page, 1, totalPages);
    const from = limit((page - 1) * pageLength + 1, 1, totalRecords);
    const to = limit((page - 1) * pageLength + pageLength, 1, totalRecords);
    const prevPageDisabled = (page <= 1);
    const nextPageDisabled = (page >= totalPages);

    return (
      <div {...props} className={classNames(className, cls('table-pagination'))}>
        <div className={cls('table-pagination-block')}>
          <div className={cls('pagination-records')}>
            {pageRecordsRenderer({ totalRecords, from, to })}
          </div>
          {(type !== 'minor') && (
            // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- delegates Escape and focus changes of its buttons
            <div
              ref={this.setDropdown}
              className={classNames(cls('dropdown'), {
                [cls('dropup')]: dropup,
                [cls('open')]: this.state.shouldOpenDropdownMenu
              })}
              onBlur={this.actions.handleDropdownBlur}
              onKeyDown={this.actions.handleDropdownKeyDown}
            >
              <button
                type="button"
                aria-haspopup="true"
                aria-expanded={this.state.shouldOpenDropdownMenu}
                className={cls('dropdown-toggle')}
                onClick={this.actions.toggleDropdownMenu}
              >
                {pageLengthRenderer({ pageLength })}
              </button>
              <ul className={cls('dropdown-menu')}>
                {pageLengthMenu.map((value) => (
                  // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events -- the anchor inside is the keyboard target
                  <li
                    key={value}
                    className={classNames({ [cls('selected')]: pageLength === value })}
                    onMouseDown={() => {
                      this.actions.selectPageLength(value, page, pageLength);
                    }}
                  >
                    <Anchor
                      onClick={(event) => {
                        // A mouse click has already been handled on mouse down
                        if (event.detail === 0) {
                          this.actions.selectPageLength(value, page, pageLength);
                        }
                      }}
                    >
                      {value}
                    </Anchor>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(type !== 'reduced' && type !== 'minor') && (
            <div className={cls('pagination-input')}>
              <AutosizeInput
                value={this.state.page}
                onChange={(event) => {
                  const nextPage = Number(event.target.value);
                  if (isNaN(nextPage)) {
                    return;
                  }
                  this.setState({ page: limit(nextPage, 1, totalPages) });
                }}
                onKeyPress={(event) => {
                  if (event.key !== 'Enter') {
                    return;
                  }
                  const nextPage = limit(this.state.page, 1, totalPages);
                  if (nextPage !== this.state.page) {
                    this.setState({ page: nextPage });
                  }
                  this.actions.changePage({ page: nextPage });
                }}
              />
              &nbsp;
              /
              &nbsp;
              {totalPages}
            </div>
          )}
          <div>
            <ul className={cls('pagination')}>
              <li className={classNames({ [cls('disabled')]: prevPageDisabled })}>
                <Anchor
                  disabled={prevPageDisabled}
                  onClick={() => {
                    const prevPage = page > 1 ? page - 1 : page;
                    if (prevPage !== this.state.page) {
                      this.setState({ page: prevPage });
                    }
                    this.actions.changePage({ page: prevPage });
                  }}
                >
                  {prevPageRenderer()}
                </Anchor>
              </li>
              <li className={classNames({ [cls('disabled')]: nextPageDisabled })}>
                <Anchor
                  disabled={nextPageDisabled}
                  onClick={() => {
                    const nextPage = page < totalPages ? page + 1 : page;
                    if (nextPage !== this.state.page) {
                      this.setState({ page: nextPage });
                    }
                    this.actions.changePage({ page: nextPage });
                  }}
                >
                  {nextPageRenderer()}
                </Anchor>
              </li>
            </ul>
          </div>
        </div>
      </div>
    );
  }
}

export { TablePagination };
