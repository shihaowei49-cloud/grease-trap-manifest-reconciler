# Grease Trap Manifest Reconciler

A zero-dependency ES module that compares grease waste pickup and disposal volumes by route, tracks Florida's 30-day manifest delivery deadline, and flags records that need review. [Interactive GitHub Pages demo](https://shihaowei49-cloud.github.io/grease-trap-manifest-reconciler/)

## Use the module

Use Node.js 20 or later or a modern browser. From this checkout, import `./src/index.js`.

```js
import { formatGallons, reconcileManifests } from './src/index.js';

const routeId = 'TAMPA-1124';
const report = reconcileManifests({
  asOf: '2026-11-28',
  pickups: [
    { id: 'P-014', routeId, pickupDate: '2026-11-24', gallons: '280.1' },
    { id: 'P-015', routeId, pickupDate: '2026-11-24', gallons: '219.9' },
  ],
  disposals: [
    {
      id: 'GWF-4872', routeId, disposalDate: '2026-11-24', gallons: '480.0',
      providedDate: '2026-11-26',
    },
  ],
});

const [route] = report.routes;
console.log(formatGallons(route.gapTenths)); // '20.0'
console.log(route.tickets[0].dueDate); // '2026-12-24'
console.log(route.flags); // ['discrepancy']
console.log(report.summary.ready); // false
```

## API

### `reconcileManifests({ pickups, disposals, asOf, toleranceGallons = 0 })`

| Input | Shape |
| --- | --- |
| `pickups` | Array of `{ id, routeId, pickupDate, gallons }` records. |
| `disposals` | Array of `{ id, routeId, disposalDate, gallons, providedDate? }` records. Omit `providedDate` or pass `null` when delivery is outstanding. |
| `asOf` | Required review date. All recorded dates must fall on or before this date. |
| `toleranceGallons` | Optional maximum absolute volume gap, inclusive. Defaults to `0`. Treat this as an internal review setting. |

Use one `routeId` per load or batch and reuse it on every pickup and disposal ticket in that batch. A batch can contain multiple pickups and multiple disposal tickets. IDs are trimmed and compared case-sensitively. Pickup IDs must be unique across pickups, and disposal IDs must be unique across tickets. Prefix ticket numbers with a facility identifier if they repeat across facilities.

Dates are exact Gregorian `YYYY-MM-DD` strings with years `0001` through `9999`. A matched disposal date must be on or after the earliest pickup in the batch. A delivery date must be on or after its disposal date. Record `providedDate` as the date the signed, completed manifest was provided to the last required recipient for all pickups covered by the ticket.

Gallons accept nonnegative decimal strings or numbers with at most one decimal place. Use decimal strings to preserve the intended value for calculated or very large inputs. Individual volumes and route totals must fit within JavaScript's safe integer range in tenths. Invalid types throw `TypeError`. Invalid values and overflowing totals throw `RangeError`.

The report contains the following fields.

| Field | Meaning |
| --- | --- |
| `asOf`, `toleranceTenths` | Review date and tolerance in integer tenths of a gallon. |
| `routes` | One entry per pickup route, in first-pickup input order. Each contains `routeId`, `pickupCount`, `pickupTenths`, `disposalTenths`, `gapTenths`, `tickets`, `flags`, and `ready`. The signed gap is pickup minus disposal. A missing ticket leaves `gapTenths` as `null` and `disposalTenths` as `0`. |
| `orphanDisposals` | Tickets with no pickup on the same route. Their volumes are excluded from route totals. |
| `summary` | `ready`, `totalRoutes`, `readyRoutes`, `missingDisposalRoutes`, `discrepancyRoutes`, `missingManifestTickets`, `lateTickets`, and `orphanDisposalTickets`. Ticket counts include orphans. `ready` requires at least one pickup route, every route ready, and zero orphan tickets. |

Each ticket contains `id`, `routeId`, `gallonsTenths`, `disposalDate`, `providedDate`, `dueDate`, `status`, and `flags`. Tickets retain their input order. A route is ready when it has a matched ticket, all its ticket deliveries are on time, and its absolute volume gap is within tolerance.

| Flag | Meaning |
| --- | --- |
| `missing-disposal` | A pickup route has no linked disposal ticket. |
| `discrepancy` | A route's absolute volume gap exceeds tolerance. |
| `missing-manifest` | Delivery is outstanding, including tickets still within the deadline. |
| `late-manifest` | Delivery occurred after the deadline or remains outstanding after it. |
| `orphan-disposal` | A disposal ticket has no matching pickup route. |

Ticket status is `pending` for outstanding delivery through the due date, `overdue` for outstanding delivery after it, `on-time` for delivery on or before it, or `late` for delivery after it.

### Helpers

- `parseGallons(value)` converts gallons to a safe integer number of tenths. For example, `'280.1'` returns `2801`.
- `formatGallons(tenths)` returns a one-decimal string from a signed safe integer. For example, `-200` returns `'-20.0'`. Invalid inputs throw `RangeError`.
- `addCalendarDays(date, days)` adds a signed safe integer number of calendar days and returns a `YYYY-MM-DD` string. Invalid date values, offsets, or years outside `0001` through `9999` throw `RangeError`. A non-string date throws `TypeError`.
- `getManifestDueDate(disposalDate)` adds `MANIFEST_DEADLINE_DAYS` (`30`) to the disposal date. It counts every calendar day, including weekends and holidays.

## Florida deadline and local requirements

Florida Statutes § 403.0741(3)(c) requires the disposal facility operator and hauler to sign the service manifest upon completion of disposal. Under § 403.0741(3)(d), the hauler must provide the signed, completed manifest to the originator and to the county and municipality where the originator is located within 30 days after disposal. The deadline tracker uses this delivery provision. [Florida Statutes § 403.0741](https://www.leg.state.fl.us/STATUTES/index.cfm?App_mode=Display_Statute&Search_String=&URL=0400-0499/0403/Sections/0403.0741.html)

**Legal disclaimer.** This tool is for planning and record review and does not provide legal advice or certify compliance. Confirm your local fats, oils and grease (FOG) ordinance, applicable deadlines, required recipients, and reporting procedures with the authority having jurisdiction (AHJ).

## Development

```sh
node --test
cmp -s src/index.js docs/lib.js
```

The Pages demo serves from `docs/`. To preview it locally, run `python3 -m http.server --directory docs` and open `http://localhost:8000`. Copy `src/index.js` to `docs/lib.js` after changing the engine.

## Related Full Workbenches

- [GreaseManifest](https://greasemanifest.runbirch.com/?utm_source=github_oss&utm_medium=repo_pages&utm_campaign=quality_wave_9)
- [Florida 30-day grease trap manifest guide](https://greasemanifest.runbirch.com/guides/florida-grease-trap-manifest-30-day-rule?utm_source=github_oss&utm_medium=repo_pages&utm_campaign=quality_wave_9)
- [HoodCertPack](https://hoodcert.runbirch.com/?utm_source=github_oss&utm_medium=repo_pages&utm_campaign=quality_wave_9)

## License

[MIT](./LICENSE)
