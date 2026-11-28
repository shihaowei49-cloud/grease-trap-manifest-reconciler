import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MANIFEST_DEADLINE_DAYS, addCalendarDays, formatGallons, getManifestDueDate,
  parseGallons, reconcileManifests,
} from '../src/index.js';

const pickup = (overrides = {}) => ({
  id: 'P-1', routeId: 'Bay-01', pickupDate: '2024-02-28', gallons: '280.1', ...overrides,
});
const disposal = (overrides = {}) => ({
  id: 'D-1', routeId: 'Bay-01', disposalDate: '2024-02-29', providedDate: '2024-03-30',
  gallons: '280.1', ...overrides,
});
const report = (overrides = {}) => reconcileManifests({
  pickups: [pickup()], disposals: [disposal()], asOf: '2024-04-01', ...overrides,
});

test('volume conversion preserves tenths, including the largest safe integer', () => {
  for (const [gallons, tenths, formatted] of [
    [0, 0, '0.0'], [0.1, 1, '0.1'], [280.1, 2801, '280.1'],
    [' 001.2 ', 12, '1.2'], ['900719925474099.1', Number.MAX_SAFE_INTEGER, '900719925474099.1'],
  ]) {
    assert.equal(parseGallons(gallons), tenths);
    assert.equal(formatGallons(tenths), formatted);
  }
  assert.equal(formatGallons(-201), '-20.1');
});

test('volume conversion rejects coercion, rounding and unsafe integer values', () => {
  for (const value of [null, true, [], {}, 1n, undefined]) {
    assert.throws(() => parseGallons(value), TypeError);
  }
  for (const value of ['', ' ', '1.00', '1.25', '-0.1', '+1', '.5', '1.', '1e2', '1,200',
    '900719925474099.2', NaN, Infinity, -1, 0.1 + 0.2]) {
    assert.throws(() => parseGallons(value), RangeError);
  }
  for (const value of [0.1, Infinity, Number.MAX_SAFE_INTEGER + 1, '10']) {
    assert.throws(() => formatGallons(value), RangeError);
  }
});

test('disposal plus 30 calendar days handles leap days, century rules and year changes', () => {
  assert.equal(MANIFEST_DEADLINE_DAYS, 30);
  for (const [date, expected] of [
    ['2024-02-01', '2024-03-02'], ['2024-02-29', '2024-03-30'],
    ['2025-02-01', '2025-03-03'], ['1900-02-01', '1900-03-03'],
    ['2000-02-01', '2000-03-02'], ['2024-12-15', '2025-01-14'],
    ['0099-12-15', '0100-01-14'], ['2024-03-09', '2024-04-08'],
  ]) {
    assert.equal(getManifestDueDate(date), expected);
  }
  assert.equal(addCalendarDays('2024-03-01', -1), '2024-02-29');
  assert.equal(addCalendarDays('0001-01-01', 0), '0001-01-01');
  assert.equal(addCalendarDays('9999-12-31', 0), '9999-12-31');
});

test('calendar arithmetic rejects invalid dates, offsets, and out-of-range results', () => {
  for (const date of ['2025-02-29', '1900-02-29', '2024-04-31', '2024-13-01', '2024-01-00',
    '2024-1-01', '2024-01-01\n', '2024-01-01T00:00:00Z', '0000-01-01', '10000-01-01']) {
    assert.throws(() => addCalendarDays(date, 1), RangeError);
  }
  assert.throws(() => addCalendarDays(new Date(), 1), TypeError);
  for (const days of [1.5, '1', Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => addCalendarDays('2024-01-01', days), RangeError);
  }
  assert.throws(() => addCalendarDays('0001-01-01', -1), RangeError);
  assert.throws(() => addCalendarDays('9999-12-31', 1), RangeError);
});

test('aggregates two fractional pickups and reports an exact 20.0 gallon shortfall', () => {
  const result = report({
    pickups: [pickup(), pickup({ id: 'P-2', gallons: '219.9' })],
    disposals: [disposal({ gallons: '480.0' })],
  });
  const route = result.routes[0];
  assert.equal(route.pickupTenths, 5000);
  assert.equal(route.disposalTenths, 4800);
  assert.equal(route.gapTenths, 200);
  assert.equal(formatGallons(route.gapTenths), '20.0');
  assert.equal(route.pickupCount, 2);
  assert.deepEqual(route.flags, ['discrepancy']);
  assert.equal(route.ready, false);
  assert.equal(result.summary.discrepancyRoutes, 1);
  assert.equal(result.summary.ready, false);
});

test('combines split disposals and tracks each deadline independently', () => {
  const result = report({
    pickups: [pickup({ gallons: '0.3' })],
    disposals: [
      disposal({ gallons: '0.1' }),
      disposal({ id: 'D-2', gallons: '0.2', disposalDate: '2024-03-01', providedDate: '2024-04-01' }),
    ],
  });
  const route = result.routes[0];
  assert.equal(route.gapTenths, 0);
  assert.deepEqual(route.tickets.map(({ id, dueDate, status }) => [id, dueDate, status]), [
    ['D-1', '2024-03-30', 'on-time'], ['D-2', '2024-03-31', 'late'],
  ]);
  assert.deepEqual(route.flags, ['late-manifest']);
  assert.equal(result.summary.lateTickets, 1);
});

test('matches an early split disposal when its pickup appears later in the input', () => {
  const result = report({
    pickups: [pickup({ pickupDate: '2024-03-01' }), pickup({ id: 'P-2', gallons: '0.1' })],
    disposals: [disposal({ gallons: '0.1' }), disposal({
      id: 'D-2', disposalDate: '2024-03-01', providedDate: '2024-03-01',
    })],
  });
  assert.equal(result.routes[0].gapTenths, 0);
  assert.equal(result.summary.ready, true);
});

test('missing deliveries are pending through the deadline day and overdue the next day', () => {
  for (const [asOf, status, flags] of [
    ['2024-03-30', 'pending', ['missing-manifest']],
    ['2024-03-31', 'overdue', ['missing-manifest', 'late-manifest']],
  ]) {
    const result = report({ asOf, disposals: [disposal({ providedDate: null })] });
    const route = result.routes[0];
    assert.equal(route.tickets[0].status, status);
    assert.deepEqual(route.tickets[0].flags, flags);
    assert.deepEqual(route.flags, flags);
    assert.equal(result.summary.missingManifestTickets, 1);
    assert.equal(result.summary.lateTickets, Number(status === 'overdue'));
    assert.equal(result.summary.ready, false);
  }
});

test('missing disposal leaves the gap and deadline unknown, even for a zero-gallon route', () => {
  const result = report({ pickups: [pickup({ gallons: 0 })], disposals: [] });
  const route = result.routes[0];
  assert.equal(route.disposalTenths, 0);
  assert.equal(route.gapTenths, null);
  assert.deepEqual(route.tickets, []);
  assert.deepEqual(route.flags, ['missing-disposal']);
  assert.equal(result.summary.missingDisposalRoutes, 1);
  assert.equal(result.summary.discrepancyRoutes, 0);
});

test('orphan tickets keep their deadline and never contribute to another route', () => {
  const result = report({ disposals: [disposal(), disposal({
    id: 'D-x', routeId: '__proto__', providedDate: undefined,
  })] });
  assert.equal(result.routes.length, 1);
  assert.equal(result.routes[0].disposalTenths, 2801);
  assert.equal(result.routes[0].ready, true);
  assert.deepEqual(result.orphanDisposals.map(({ id, status, flags }) => ({ id, status, flags })), [
    { id: 'D-x', status: 'overdue', flags: ['missing-manifest', 'late-manifest', 'orphan-disposal'] },
  ]);
  assert.equal(result.summary.orphanDisposalTickets, 1);
  assert.equal(result.summary.missingManifestTickets, 1);
  assert.equal(result.summary.lateTickets, 1);
  assert.equal(result.summary.readyRoutes, 1);
  assert.equal(result.summary.ready, false);
});

test('route summaries retain input order and expose an inclusive tolerance and signed gap', () => {
  const result = report({
    pickups: [pickup({ routeId: ' Bay-01 ' }), pickup({ id: 'P-2', routeId: 'Bay-02', gallons: 10 })],
    disposals: [disposal({ id: 'D-2', routeId: 'Bay-02', gallons: 10 }), disposal({ gallons: '280.2' })],
    toleranceGallons: '0.1',
  });
  assert.deepEqual(result.routes.map(({ routeId, gapTenths, ready }) => [routeId, gapTenths, ready]), [
    ['Bay-01', -1, true], ['Bay-02', 0, true],
  ]);
  assert.equal(result.asOf, '2024-04-01');
  assert.equal(result.toleranceTenths, 1);
  assert.deepEqual(result.summary, {
    ready: true, totalRoutes: 2, readyRoutes: 2, missingDisposalRoutes: 0,
    discrepancyRoutes: 0, missingManifestTickets: 0, lateTickets: 0, orphanDisposalTickets: 0,
  });
  assert.deepEqual(report({ disposals: [disposal({ gallons: '280.2' })] }).routes[0].flags, ['discrepancy']);
  assert.equal(report({ pickups: [], disposals: [] }).summary.ready, false);
});

test('rejects malformed records, blank IDs, duplicates, and out-of-order dates', () => {
  for (const [input, error, message] of [
    [{ pickups: null }, TypeError, /pickups/],
    [{ disposals: {} }, TypeError, /disposals/],
    [{ pickups: [null] }, TypeError, /pickups\[0\]/],
    [{ disposals: Array(1) }, TypeError, /disposals\[0\]/],
    [{ pickups: [pickup({ id: 1 })] }, TypeError, /\.id/],
    [{ disposals: [disposal({ routeId: ' ' })] }, RangeError, /routeId/],
    [{ pickups: [pickup(), pickup({ id: ' P-1 ' })] }, RangeError, /duplicate/],
    [{ disposals: [disposal(), disposal({ routeId: 'other' })] }, RangeError, /duplicate/],
    [{ asOf: '04/01/2024' }, RangeError, /asOf/],
    [{ pickups: [pickup({ pickupDate: '2024-04-02' })] }, RangeError, /asOf/],
    [{ disposals: [disposal({ disposalDate: '2024-04-02' })] }, RangeError, /asOf/],
    [{ disposals: [disposal({ disposalDate: '2024-02-27' })] }, RangeError, /first pickup/],
    [{ disposals: [disposal({ providedDate: '2024-02-28' })] }, RangeError, /before disposal/],
    [{ disposals: [disposal({ providedDate: '2024-04-02' })] }, RangeError, /asOf/],
    [{ disposals: [disposal({ providedDate: '' })] }, RangeError, /providedDate/],
    [{ pickups: [pickup({ gallons: '2.57' })] }, RangeError, /gallons/],
    [{ toleranceGallons: -0.1 }, RangeError, /toleranceGallons/],
  ]) {
    assert.throws(() => report(input), { name: error.name, message });
  }
  assert.throws(() => reconcileManifests(null), TypeError);
});

test('rejects overflow in each route total before comparing volumes', () => {
  const max = '900719925474099.1';
  assert.throws(() => report({
    pickups: [pickup({ gallons: max }), pickup({ id: 'P-2', gallons: '0.1' })],
  }), /pickup total/);
  assert.throws(() => report({
    disposals: [disposal({ gallons: max }), disposal({ id: 'D-2', gallons: '0.1' })],
  }), /disposal total/);
});
