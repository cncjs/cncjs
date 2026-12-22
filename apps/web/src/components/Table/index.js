import classNames from 'classnames';
import _get from 'lodash/get';
import PropTypes from 'prop-types';
import React from 'react';
import './table.css';

// Local replacement for `@trendmicro/react-table` (v1.0.1-alpha.2): same props and look, rendered as a semantic
// <table> (sticky <thead> for `useFixedHeader`, plain CSS for the hover state). Not supported (unused by the app):
// left-fixed columns (`column.fixed`). The stylesheet keeps the library's `table---<name>---x` class names, which
// `styles/theme-overrides.styl` matches with `[class*=...]`.
const cls = (name) => `table---${name}---x`;

const getRowKey = (rowKey, record, index) => {
  const key = (typeof rowKey === 'function') ? rowKey(record, index) : _get(record, rowKey);
  return (key === undefined || key === null) ? `table_row_${index}` : key;
};

const renderContent = (content) => (typeof content === 'function' ? content() : content);

const HeaderCell = ({ column }) => {
  const { sortable, sortOrder, onClick, style, headerStyle, width } = column;
  const { title = '' } = column;
  const sorted = sortable && (sortOrder === 'asc' || sortOrder === 'desc');
  const interactive = !!onClick;
  const handleKeyDown = interactive
    ? (event) => {
      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        onClick(event);
      }
    }
    : undefined;
  let ariaSort;
  if (sortable) {
    ariaSort = { asc: 'ascending', desc: 'descending' }[sortOrder] || 'none';
  }

  return (
    <th
      scope="col"
      className={classNames(
        column.className,
        column.headerClassName,
        cls('th'),
        { [cls('sortable')]: sortable, [cls('sortable-highlight')]: sorted },
      )}
      style={{ ...(width ? { width } : null), ...style, ...headerStyle }}
      aria-sort={ariaSort}
      tabIndex={interactive ? 0 : undefined}
      onClick={onClick}
      onKeyDown={handleKeyDown}
    >
      <div className={cls('th-content')}>
        {renderContent(title)}
        {sortable && sortOrder === 'asc' && <i className={cls('order-asc')} aria-hidden="true" />}
        {sortable && sortOrder === 'desc' && <i className={cls('order-desc')} aria-hidden="true" />}
      </div>
    </th>
  );
};

HeaderCell.propTypes = {
  column: PropTypes.object.isRequired
};

const Row = ({ columns, record, rowIndex, className, onRowClick, expanded, expandedRowRender }) => {
  const clickable = typeof onRowClick === 'function';
  const handleClick = clickable ? (event) => onRowClick(record, rowIndex, event) : undefined;
  const handleKeyDown = clickable
    ? (event) => {
      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        onRowClick(record, rowIndex, event);
      }
    }
    : undefined;

  return (
    <>
      <tr
        className={classNames(cls('tr'), className, { [cls('tr-clickable')]: clickable })}
        tabIndex={clickable ? 0 : undefined}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
      >
        {columns.map((column, index) => {
          // `dataKey` is an alias for `dataIndex`
          const dataKey = (column.dataKey !== undefined) ? column.dataKey : column.dataIndex;
          let value = _get(record, dataKey);
          if (typeof column.render === 'function') {
            value = column.render(value, record, rowIndex);
          }
          return (
            <td
              key={column.key !== undefined ? column.key : index}
              className={classNames(column.className, column.cellClassName, cls('td'))}
              style={{ ...column.style, ...column.cellStyle }}
            >
              <div className={cls('td-content')}>
                {value}
              </div>
            </td>
          );
        })}
      </tr>
      {expanded && expandedRowRender && (
        <tr className={cls('tr-expand')}>
          <td className={cls('td')} colSpan={columns.length}>
            {expandedRowRender(record, rowIndex)}
          </td>
        </tr>
      )}
    </>
  );
};

Row.propTypes = {
  columns: PropTypes.array.isRequired,
  record: PropTypes.object,
  rowIndex: PropTypes.number,
  className: PropTypes.string,
  onRowClick: PropTypes.func,
  expanded: PropTypes.bool,
  expandedRowRender: PropTypes.func
};

const Table = ({
  bordered = true,
  justified = true,
  columns = [],
  data = [],
  hoverable = true,
  loading = false,
  maxHeight = 0,
  useFixedHeader = false,
  showHeader = true,
  title,
  footer,
  className,
  emptyText = () => 'No Data',
  expandedRowKeys,
  expandedRowRender,
  loaderRender,
  onRowClick,
  rowClassName = () => '',
  rowKey = 'key',
  ...props
}) => {
  const visibleColumns = columns.filter(Boolean);
  const records = data;
  const noData = records.length === 0;
  const scrollStyle = (maxHeight > 0) ? { maxHeight } : undefined;
  const expandedKeys = expandedRowKeys || [];

  return (
    <div
      {...props}
      className={classNames(
        className,
        cls('table-wrapper'),
        {
          [cls('table-minimalism')]: !bordered,
          [cls('table-bordered')]: bordered,
          [cls('table-auto-fit')]: !justified,
          [cls('table-fixed-header')]: useFixedHeader,
          [cls('table-no-data')]: noData,
          [cls('table-hover')]: hoverable,
        },
      )}
    >
      {title && (
        <div className={cls('title')}>
          {renderContent(title)}
        </div>
      )}
      <div className={cls('table-area')}>
        <div className={cls('table-scroll')} style={scrollStyle}>
          <table
            className={cls('table')}
            aria-busy={loading || undefined}
            style={justified ? { tableLayout: 'fixed' } : undefined}
          >
            {showHeader && (
              <thead className={cls('thead')}>
                <tr className={cls('tr')}>
                  {visibleColumns.map((column, index) => (
                    <HeaderCell key={column.key !== undefined ? column.key : index} column={column} />
                  ))}
                </tr>
              </thead>
            )}
            <tbody className={cls('tbody')}>
              {records.map((record, index) => {
                const key = getRowKey(rowKey, record, index);
                return (
                  <Row
                    key={key}
                    columns={visibleColumns}
                    record={record}
                    rowIndex={index}
                    className={rowClassName(record, key)}
                    onRowClick={onRowClick}
                    expanded={expandedKeys.indexOf(key) >= 0}
                    expandedRowRender={expandedRowRender}
                  />
                );
              })}
              {noData && (
                <tr className={cls('tr')}>
                  <td
                    className={classNames(cls('table-placeholder'), { [cls('table-no-data-loader')]: loading })}
                    colSpan={Math.max(visibleColumns.length, 1)}
                  >
                    {!loading && emptyText()}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {loading && (loaderRender
          ? loaderRender()
          : (
            <div
              className={classNames(cls('loader-overlay'), { [cls('no-header')]: !showHeader })}
              role="status"
              aria-live="polite"
            >
              <span className={classNames(cls('loader'), cls('loader-large'))} />
            </div>
          )
        )}
      </div>
      {footer && (
        <div className={cls('tfoot')}>
          {renderContent(footer)}
        </div>
      )}
    </div>
  );
};

Table.propTypes = {
  bordered: PropTypes.bool,
  justified: PropTypes.bool,
  columns: PropTypes.array,
  data: PropTypes.array,
  emptyText: PropTypes.func,
  expandedRowKeys: PropTypes.array,
  expandedRowRender: PropTypes.func,
  footer: PropTypes.oneOfType([PropTypes.node, PropTypes.func]),
  hoverable: PropTypes.bool,
  loading: PropTypes.bool,
  loaderRender: PropTypes.func,
  maxHeight: PropTypes.number,
  onRowClick: PropTypes.func,
  showHeader: PropTypes.bool,
  title: PropTypes.oneOfType([PropTypes.node, PropTypes.func]),
  useFixedHeader: PropTypes.bool,
  rowClassName: PropTypes.func,
  rowKey: PropTypes.oneOfType([PropTypes.string, PropTypes.func])
};

export default Table;
