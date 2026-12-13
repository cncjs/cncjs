// Matches status reports to the status queries (?) that asked for them, for controllers that send a
// status report only in answer to a query, one report per query, in the order of the queries (Grbl,
// Smoothie).
//
// One query is outstanding at a time: the poll, the named statusreport command and a client's raw ?
// share it. A query carries a mark: what the controller knew about the program when it wrote the
// query (e.g. whether every program line was answered then). A report hands back the mark of the
// query it answers, so the controller can tell a report requested after the last program reply
// from an earlier one.
//
// Reports are matched to queries by order, never by the time they arrive. A query not answered
// within the timeout stays in line, and a new query may be written after it, as the poll always
// did. If its report is only late, each report still meets its own query. If its report was lost,
// every later report is matched to the query before its own, which was written earlier: the mark
// then understates what the report shows, which can delay a decision by one query but never makes
// an earlier report count as a later one.

class StatusQueries {
  timeout;

  // The queries written and not matched to a report yet, oldest first: { sentAt, reportsBefore, mark }
  pending = [];

  // The number of reports taken so far
  reportCount = 0;

  /**
   * @param timeout - after how many milliseconds without a report another query may be written
   */
  constructor({ timeout = 5000 } = {}) {
    this.timeout = timeout;
  }

  /**
   * @brief Tells whether a query may be written now: no query is outstanding, or a report has
   *   arrived since the newest query was written (the newest query's own report, or one owed to
   *   an earlier query if a report was lost), or the newest query has had no report within the
   *   timeout.
   * @param now - the current time in milliseconds
   * @return true if a query may be written
   */
  canQuery(now) {
    const newest = this.pending[this.pending.length - 1];

    if (!newest) {
      return true;
    }

    if (this.reportCount > newest.reportsBefore) {
      return true;
    }

    return (now - newest.sentAt) >= this.timeout;
  }

  /**
   * @brief Tells whether the newest query has had no report within the timeout.
   * @param now - the current time in milliseconds
   * @return true if the newest query is overdue
   */
  isOverdue(now) {
    const newest = this.pending[this.pending.length - 1];

    return !!newest && (this.reportCount <= newest.reportsBefore) && ((now - newest.sentAt) >= this.timeout);
  }

  /**
   * @brief Notes a query written to the controller.
   * @param now - the current time in milliseconds
   * @param mark - what the controller knew when it wrote the query; handed back with its report
   */
  noteQuery(now, mark = null) {
    this.pending.push({ sentAt: now, reportsBefore: this.reportCount, mark });
  }

  /**
   * @brief Takes a status report from the controller and matches it to the oldest query in line.
   * @return { mark } of the matched query, or null if no query was in line
   */
  takeReport() {
    this.reportCount += 1;

    const query = this.pending.shift();

    return query ? { mark: query.mark } : null;
  }

  /**
   * @brief Forgets every query: after a confirmed reset or on a new connection, no report is owed.
   */
  clear() {
    this.pending = [];
  }
}

export default StatusQueries;
