import React from 'react';
import * as Paginations from '@trendmicro/react-paginations';
import '@trendmicro/react-paginations/dist/react-paginations.css';
import i18n from 'app/lib/i18n';

/**
 * @brief Renders the record count shown next to the page controls.
 * @param totalRecords - number of records in the table
 * @param from - number of the first record on the page
 * @param to - number of the last record on the page
 * @return the text to show
 */
const renderPageRecords = ({ totalRecords, from, to }) => {
  if (totalRecords > 0) {
    return i18n._('Records: {{from}} - {{to}} / {{total}}', {
      from,
      to,
      total: totalRecords
    });
  }

  return i18n._('Records: {{total}}', { total: totalRecords });
};

/**
 * @brief Renders the label of the page length dropdown.
 * @param pageLength - number of records per page
 * @return the label element
 */
const renderPageLength = ({ pageLength }) => (
  <span>
    {i18n._('{{pageLength}} per page', { pageLength })}
    <i className="caret" />
  </span>
);

/**
 * @brief Renders the previous page button content.
 * @return the icon element
 */
const renderPrevPage = () => <i className="fa fa-angle-left" />;

/**
 * @brief Renders the next page button content.
 * @return the icon element
 */
const renderNextPage = () => <i className="fa fa-angle-right" />;

/**
 * @brief Table pagination with the CNCjs page renderers. The previous and next page renderers are defaults a caller
 * can replace; the record count and page length renderers are fixed.
 * @param props - the props of @trendmicro/react-paginations TablePagination
 * @return the pagination element
 */
export const TablePagination = (props) => {
  return (
    <Paginations.TablePagination
      prevPageRenderer={renderPrevPage}
      nextPageRenderer={renderNextPage}
      {...props}
      pageRecordsRenderer={renderPageRecords}
      pageLengthRenderer={renderPageLength}
    />
  );
};
