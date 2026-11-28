import { formatGallons, reconcileManifests } from './lib.js';

const form = document.querySelector('#manifest-form');
const asOf = document.querySelector('#as-of');
const tolerance = document.querySelector('#tolerance');
const error = document.querySelector('#form-error');
const overview = document.querySelector('#overview');
const resultsTitle = document.querySelector('#results-title');
const resultStatus = document.querySelector('#result-status');
const resultCounts = document.querySelector('#result-counts');
const results = document.querySelector('#route-results');

const pickups = {
  label: 'Pickup',
  rows: document.querySelector('#pickups'),
  template: document.querySelector('#pickup-template'),
  add: document.querySelector('#add-pickup'),
};
const disposals = {
  label: 'Ticket',
  rows: document.querySelector('#disposals'),
  template: document.querySelector('#disposal-template'),
  add: document.querySelector('#add-disposal'),
};
const flagLabels = {
  'missing-disposal': 'Missing disposal ticket',
  discrepancy: 'Volume discrepancy',
  'missing-manifest': 'Manifest delivery missing',
  'late-manifest': 'Manifest delivery late',
};
const statusLabels = {
  'on-time': 'Provided on time',
  late: 'Provided late',
  pending: 'Delivery pending',
  overdue: 'Delivery overdue',
};

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function updateOverview(state, title, detail) {
  overview.dataset.state = state;
  resultStatus.textContent = title;
  resultCounts.textContent = detail;
}

function markDirty() {
  error.textContent = '';
  if (overview.dataset.state === 'dirty') return;
  results.replaceChildren();
  updateOverview('dirty', 'Records changed', 'Select Reconcile to review the current records.');
}

function numberRows(group) {
  for (const [index, row] of [...group.rows.children].entries()) {
    row.querySelector('legend').textContent = `${group.label} ${index + 1}`;
  }
}

function addRecord(group, values, focus = true) {
  const row = group.template.content.firstElementChild.cloneNode(true);
  for (const input of row.querySelectorAll('input')) input.value = values[input.name] ?? '';
  row.querySelector('.remove').addEventListener('click', () => {
    row.remove();
    numberRows(group);
    markDirty();
    group.add.focus();
  });
  group.rows.append(row);
  numberRows(group);
  if (focus) row.querySelector('input').focus();
}

function readRecords(group) {
  return Array.from(group.rows.children, (row) => Object.fromEntries(
    Array.from(row.querySelectorAll('input'), (input) => [input.name, input.value || null]),
  ));
}

function volume(label, tenths, className) {
  const item = element('div', undefined, className);
  item.append(element('dt', label), element('dd', tenths === null ? '—' : `${formatGallons(tenths)} gal`));
  return item;
}

function ticketList(tickets, orphan = false) {
  const list = element('ul', undefined, 'ticket-list');
  for (const ticket of tickets) {
    const item = element('li');
    const top = element('div', undefined, 'ticket-top');
    const status = element('span', statusLabels[ticket.status], 'ticket-status');
    status.dataset.status = ticket.status;
    top.append(element('strong', ticket.id), status);
    const details = [`${formatGallons(ticket.gallonsTenths)} gal`, `Disposed ${ticket.disposalDate}`];
    if (orphan) details.unshift(`Route ${ticket.routeId}`);
    const deadlines = [`Due ${ticket.dueDate}`];
    if (ticket.providedDate) deadlines.push(`Provided ${ticket.providedDate}`);
    item.append(top, element('p', details.join(' · '), 'ticket-info'),
      element('p', deadlines.join(' · '), 'ticket-info'));
    list.append(item);
  }
  return list;
}

function routeCard(route) {
  const card = element('article', undefined, 'result-card');
  const { pickupCount, tickets, gapTenths, flags } = route;
  const counts = `${pickupCount} ${pickupCount === 1 ? 'pickup' : 'pickups'} · ${tickets.length} ${tickets.length === 1 ? 'ticket' : 'tickets'}`;
  card.append(element('h3', `Route ${route.routeId}`), element('p', counts, 'route-meta'));
  const volumes = element('dl', undefined, 'volumes');
  volumes.append(volume('Picked up', route.pickupTenths),
    volume('Disposed', tickets.length ? route.disposalTenths : null),
    volume('Gap', gapTenths, flags.includes('discrepancy') ? 'discrepancy' : undefined));
  card.append(volumes);
  if (flags.length) {
    const flagList = element('ul', undefined, 'flags');
    for (const flag of flags) flagList.append(element('li', flagLabels[flag], 'flag'));
    card.append(flagList);
  }
  if (tickets.length) card.append(ticketList(tickets));
  return card;
}

function render(report) {
  const { summary, routes, orphanDisposals } = report;
  const counts = [`${summary.readyRoutes} / ${summary.totalRoutes} routes ready`];
  if (summary.lateTickets) counts.push(`${summary.lateTickets} late`);
  if (summary.orphanDisposalTickets) counts.push(`${summary.orphanDisposalTickets} orphaned`);
  const hasRecords = summary.totalRoutes > 0 || summary.orphanDisposalTickets > 0;
  if (!hasRecords) {
    updateOverview('waiting', 'No route records', 'Add a pickup or disposal ticket to begin.');
  } else {
    const title = summary.ready ? 'All routes ready' : 'Review needed';
    updateOverview(summary.ready ? 'ready' : 'review', title, counts.join(' · '));
  }
  results.replaceChildren(...routes.map(routeCard));
  if (orphanDisposals.length) {
    const card = element('article', undefined, 'result-card');
    card.append(element('h3', 'Orphan disposal tickets'),
      element('p', 'These tickets have no pickup on the same route.', 'route-meta'), ticketList(orphanDisposals, true));
    results.append(card);
  }
}

function reconcile(focusResults = false) {
  error.textContent = '';
  try {
    render(reconcileManifests({
      pickups: readRecords(pickups),
      disposals: readRecords(disposals),
      asOf: asOf.value,
      toleranceGallons: tolerance.value,
    }));
    if (focusResults) resultsTitle.focus();
  } catch (problem) {
    results.replaceChildren();
    updateOverview('waiting', 'Review pending', 'Correct the route records and reconcile again.');
    error.textContent = problem.message;
  }
}

function loadExample(focusResults = false) {
  pickups.rows.replaceChildren();
  disposals.rows.replaceChildren();
  asOf.value = '2026-11-28';
  tolerance.value = '0.0';
  const routeId = 'TAMPA-1124';
  const pickupDate = '2026-11-24';
  addRecord(pickups, { id: 'Harbor Diner', routeId, pickupDate, gallons: '280' }, false);
  addRecord(pickups, { id: 'Palmetto Kitchen', routeId, pickupDate, gallons: '220' }, false);
  addRecord(disposals, {
    id: 'GWF-4872', routeId, gallons: '480', disposalDate: '2026-11-24', providedDate: '2026-11-26',
  }, false);
  reconcile(focusResults);
}

for (const group of [pickups, disposals]) {
  group.add.addEventListener('click', () => {
    const routeId = pickups.rows.querySelector('[name="routeId"]')?.value;
    addRecord(group, { routeId });
    markDirty();
  });
}
form.addEventListener('input', markDirty);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  reconcile(true);
});
document.querySelector('#load-example').addEventListener('click', () => loadExample(true));
loadExample();
