/*
MIT License

Copyright (c) 2026 shihaowei49-cloud contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/

export const MANIFEST_DEADLINE_DAYS = 30;

export function parseGallons(value, field = 'gallons') {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new TypeError(`${field} must be a string or number`);
  }
  const parts = /^(\d+)(?:\.(\d))?$/.exec(String(value).trim());
  if (!parts) throw new RangeError(`${field} must be nonnegative with at most one decimal place`);
  const tenths = Number(`${parts[1]}${parts[2] ?? '0'}`);
  if (!Number.isSafeInteger(tenths)) throw new RangeError(`${field} exceeds the safe integer range in tenths`);
  return tenths;
}

export function formatGallons(tenths) {
  if (!Number.isSafeInteger(tenths)) throw new RangeError('tenths must be a safe integer');
  const digits = String(Math.abs(tenths)).padStart(2, '0');
  return `${tenths < 0 ? '-' : ''}${digits.slice(0, -1)}.${digits.slice(-1)}`;
}

function parseDate(value, field) {
  if (typeof value !== 'string') throw new TypeError(`${field} must be a YYYY-MM-DD string`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    throw new RangeError(`${field} must be a valid YYYY-MM-DD date`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RangeError(`${field} must be a valid YYYY-MM-DD date`);
  }
  return date;
}

export function addCalendarDays(value, days) {
  const date = parseDate(value, 'date');
  if (!Number.isSafeInteger(days)) throw new RangeError('days must be a safe integer');
  date.setUTCDate(date.getUTCDate() + days);
  const year = date.getUTCFullYear();
  if (!(year >= 1 && year <= 9999)) throw new RangeError('resulting year must be between 0001 and 9999');
  return date.toISOString().slice(0, 10);
}

export function getManifestDueDate(disposalDate) {
  return addCalendarDays(disposalDate, MANIFEST_DEADLINE_DAYS);
}

function requireRecord(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${field} must be an object`);
  }
}

function readId(value, field) {
  if (typeof value !== 'string') throw new TypeError(`${field} must be a string`);
  const id = value.trim();
  if (!id) throw new RangeError(`${field} must not be blank`);
  return id;
}

function readRecordIds(record, field, seen) {
  requireRecord(record, field);
  const id = readId(record.id, `${field}.id`);
  if (seen.has(id)) throw new RangeError(`${field}.id is a duplicate: ${id}`);
  seen.add(id);
  return { id, routeId: readId(record.routeId, `${field}.routeId`) };
}

function checkObservedDate(value, field, asOf) {
  parseDate(value, field);
  if (value > asOf) throw new RangeError(`${field} cannot be after asOf`);
}

function addVolume(total, tenths, field) {
  const sum = total + tenths;
  if (!Number.isSafeInteger(sum)) throw new RangeError(`${field} exceeds the safe integer range in tenths`);
  return sum;
}

function readTicket(record, field, seen, asOf) {
  const ids = readRecordIds(record, field, seen);
  const { disposalDate, providedDate = null } = record;
  checkObservedDate(disposalDate, `${field}.disposalDate`, asOf);
  if (providedDate !== null) {
    checkObservedDate(providedDate, `${field}.providedDate`, asOf);
    if (providedDate < disposalDate) throw new RangeError(`${field}.providedDate cannot be before disposal`);
  }

  const gallonsTenths = parseGallons(record.gallons, `${field}.gallons`);
  const dueDate = getManifestDueDate(disposalDate);
  const missing = providedDate === null;
  const late = (providedDate ?? asOf) > dueDate;
  const status = missing ? (late ? 'overdue' : 'pending') : (late ? 'late' : 'on-time');
  const flags = [];
  if (missing) flags.push('missing-manifest');
  if (late) flags.push('late-manifest');
  return { ...ids, gallonsTenths, disposalDate, providedDate, dueDate, status, flags };
}

function summarizeRoute(route, toleranceTenths) {
  const flags = new Set();
  let gapTenths = null;
  if (route.tickets.length === 0) {
    flags.add('missing-disposal');
  } else {
    gapTenths = route.pickupTenths - route.disposalTenths;
    if (Math.abs(gapTenths) > toleranceTenths) flags.add('discrepancy');
  }
  for (const ticket of route.tickets) {
    for (const flag of ticket.flags) flags.add(flag);
  }
  const { routeId, pickupCount, pickupTenths, disposalTenths, tickets } = route;
  return { routeId, pickupCount, pickupTenths, disposalTenths, gapTenths, tickets, flags: [...flags], ready: flags.size === 0 };
}

export function reconcileManifests(input) {
  requireRecord(input, 'input');
  const { pickups, disposals, asOf, toleranceGallons = 0 } = input;
  if (!Array.isArray(pickups)) throw new TypeError('pickups must be an array');
  if (!Array.isArray(disposals)) throw new TypeError('disposals must be an array');
  parseDate(asOf, 'asOf');
  const toleranceTenths = parseGallons(toleranceGallons, 'toleranceGallons');
  const routesById = new Map();
  const pickupIds = new Set();
  for (const [index, record] of pickups.entries()) {
    const field = `pickups[${index}]`;
    const { routeId } = readRecordIds(record, field, pickupIds);
    const { pickupDate } = record;
    checkObservedDate(pickupDate, `${field}.pickupDate`, asOf);
    let route = routesById.get(routeId);
    if (!route) {
      route = { routeId, firstPickupDate: pickupDate, pickupCount: 0, pickupTenths: 0, disposalTenths: 0, tickets: [] };
      routesById.set(routeId, route);
    }
    if (pickupDate < route.firstPickupDate) route.firstPickupDate = pickupDate;
    route.pickupCount += 1;
    const tenths = parseGallons(record.gallons, `${field}.gallons`);
    route.pickupTenths = addVolume(route.pickupTenths, tenths, `${field} pickup total`);
  }

  const ticketIds = new Set();
  const orphanDisposals = [];
  let missingManifestTickets = 0;
  let lateTickets = 0;
  for (const [index, record] of disposals.entries()) {
    const field = `disposals[${index}]`;
    const ticket = readTicket(record, field, ticketIds, asOf);
    if (ticket.flags.includes('missing-manifest')) missingManifestTickets += 1;
    if (ticket.flags.includes('late-manifest')) lateTickets += 1;
    const route = routesById.get(ticket.routeId);
    if (!route) {
      ticket.flags.push('orphan-disposal');
      orphanDisposals.push(ticket);
      continue;
    }
    if (ticket.disposalDate < route.firstPickupDate) {
      throw new RangeError(`${field}.disposalDate cannot be before the first pickup on its route`);
    }
    route.tickets.push(ticket);
    route.disposalTenths = addVolume(route.disposalTenths, ticket.gallonsTenths, `${field} disposal total`);
  }

  const routes = [...routesById.values()].map((route) => summarizeRoute(route, toleranceTenths));
  const readyRoutes = routes.filter((route) => route.ready).length;
  const summary = {
    ready: routes.length > 0 && readyRoutes === routes.length && orphanDisposals.length === 0,
    totalRoutes: routes.length,
    readyRoutes,
    missingDisposalRoutes: routes.filter((route) => route.flags.includes('missing-disposal')).length,
    discrepancyRoutes: routes.filter((route) => route.flags.includes('discrepancy')).length,
    missingManifestTickets,
    lateTickets,
    orphanDisposalTickets: orphanDisposals.length,
  };
  return { asOf, toleranceTenths, routes, orphanDisposals, summary };
}
