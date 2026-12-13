/* eslint-env jest */
import StatusQueries from '../status-queries';

describe('StatusQueries', () => {
  test('one query is outstanding until its report arrives, which hands back its mark', () => {
    const queries = new StatusQueries({ timeout: 5000 });

    expect(queries.canQuery(0)).toBe(true);
    queries.noteQuery(0, 'first');
    expect(queries.canQuery(100)).toBe(false);

    expect(queries.takeReport()).toEqual({ mark: 'first' });
    expect(queries.canQuery(100)).toBe(true);
  });

  test('a report without a query in line matches nothing', () => {
    const queries = new StatusQueries();

    expect(queries.takeReport()).toBe(null);
  });

  test('a query without a report within the timeout lets another query go out; a late report still meets its own query', () => {
    const queries = new StatusQueries({ timeout: 5000 });
    queries.noteQuery(0, 'before');

    expect(queries.isOverdue(4999)).toBe(false);
    expect(queries.canQuery(4999)).toBe(false);
    expect(queries.isOverdue(5000)).toBe(true);
    expect(queries.canQuery(5000)).toBe(true);
    queries.noteQuery(5000, 'after');

    // The late report answers the first query, not the one just written
    expect(queries.takeReport()).toEqual({ mark: 'before' });
    expect(queries.takeReport()).toEqual({ mark: 'after' });
  });

  test('after a lost report every report meets the query before its own, and polling goes on', () => {
    const queries = new StatusQueries({ timeout: 5000 });
    queries.noteQuery(0, 'lost');
    queries.noteQuery(5000, 'q2');

    // The report to q2 is matched to the lost query's earlier mark
    expect(queries.takeReport()).toEqual({ mark: 'lost' });

    // A report arrived since q2 was written: the next query need not wait for the timeout
    expect(queries.canQuery(5100)).toBe(true);
    queries.noteQuery(5100, 'q3');
    expect(queries.takeReport()).toEqual({ mark: 'q2' });
    expect(queries.canQuery(5200)).toBe(true);
  });

  test('clear forgets every query', () => {
    const queries = new StatusQueries();
    queries.noteQuery(0, 'a');

    queries.clear();

    expect(queries.canQuery(1)).toBe(true);
    expect(queries.takeReport()).toBe(null);
  });
});
