import type { Input } from '@systems-lens/engine';
import { ids } from '../compile';
import type { Recipe } from '../recipe';

/**
 * Essential Dynamics: the Dust Ranger enclosure order, as it stood on Sunday afternoon, 1 Nov 2026.
 * From the quote, the printer screen and Shaun's notes. Values marked ASSUMED weren't given.
 *
 * Two workshops: printing, assembly and shipping at home; cutting, cleaning, tapping and welding at
 * the other workshop. The vocabulary has no places yet, so Shaun appears twice, once per workshop,
 * each with the hours he's there for this job; carrying parts between them isn't modelled.
 * The fasteners are one hardware kit (bought to cover all 100), except the M6 nuts pressed into
 * the lower housing mid-print.
 */
export const dustRanger: Recipe = {
  name: 'Dust Ranger enclosures',
  now: { day: 'sun', time: '14:00' }, // "Sunday afternoon" (ASSUMED 14:00)
  deliver: { item: 'enclosure', quantity: 100, done: 18 }, // 8 delivered + 10 ready for delivery

  items: [
    { id: 'enclosure', label: 'Enclosure' },
    // 12 kg bought yesterday in Perth, plus what's loaded in the printers' AMS units (ASSUMED ~5 kg
    // across 11 part-used spools). The 60 kg on order has no ETA: see `filamentDelivery`.
    { id: 'petg', label: 'PETG filament', unit: 'g', onHand: 17000 },
    { id: 'm6-nut', label: 'M6 hex nut', onHand: 800 }, // ordered to cover all 100
    { id: 'hardware-kit', label: 'Hardware kit (bolts, screws, washers, nylocs)', onHand: 82 }, // ordered to cover all 100
    { id: 'window-mirror-pair', label: 'Window and mirror pair', onHand: 82 },
    { id: 'upper-housing', label: 'Upper housing (lid)', onHand: 22 }, // 13 for the half-built units + 9 spare
    { id: 'lower-housing', label: 'Lower housing', onHand: 13 }, // the 13 half-built units waiting on mid plates and retainers
    // ASSUMED enough: the rest of the order needs ~6.9 sheets at an assumed 20 parts per sheet.
    { id: 'sheet', label: 'Sheet for mid plates and retainers', onHand: 10 },
    { id: 'mid-plate', label: 'Mid plate (cut)', onHand: 13 }, // pre-cut for the 13, finishing this week
    { id: 'mid-plate-clean', label: 'Mid plate, cleaned up', onHand: 0 },
    { id: 'mid-plate-fitted', label: 'Mid plate, hardware fitted', onHand: 0 },
    { id: 'mid-plate-welded', label: 'Mid plate, bolts TIG welded', onHand: 0 },
    { id: 'window-retainer', label: 'Window retainer (cut)', onHand: 13 }, // pre-cut for the 13
    { id: 'window-retainer-tapped', label: 'Window retainer, tapped', onHand: 0 },
  ],

  // Hands-on steps in the order Shaun's time goes to them at each workshop.
  steps: [
    // Home
    {
      makes: 'enclosure',
      label: 'Assemble enclosure',
      uses: {
        'upper-housing': 1,
        'lower-housing': 1,
        'mid-plate-welded': 1,
        'window-retainer-tapped': 1,
        'window-mirror-pair': 1,
        'hardware-kit': 1,
      },
      // fit mirror 1, fit retainer 1, side bolts and nuts 1, fit mid plate 1, lid and cable glands 2
      work: { by: 'shaun-home', time: '6m' },
    },
    { makes: 'upper-housing', label: 'Print upper housing', uses: { petg: 560 }, job: { time: '13h30m', attend: 'shaun-home' } },
    {
      makes: 'lower-housing',
      label: 'Print lower housing',
      uses: { petg: 650, 'm6-nut': 8 },
      // Stops twice for nuts to be pressed in; ~16 h of printing in all.
      job: { time: '16h', holds: ['7h0m36s', '11h59m'], attend: 'shaun-home' },
    },
    // The other workshop: finish the backlog first, cut more as it runs low.
    { makes: 'mid-plate-welded', label: 'TIG weld mid plate bolts', uses: { 'mid-plate-fitted': 1 }, work: { by: 'shaun-workshop', time: '2m' } },
    { makes: 'mid-plate-fitted', label: 'Add mid plate hardware', uses: { 'mid-plate-clean': 1 }, work: { by: 'shaun-workshop', time: '2m' } },
    { makes: 'mid-plate-clean', label: 'Clean up mid plate', uses: { 'mid-plate': 1 }, work: { by: 'shaun-workshop', time: '2m' } }, // ASSUMED 2 min
    { makes: 'window-retainer-tapped', label: 'Tap window retainer', uses: { 'window-retainer': 1 }, work: { by: 'shaun-workshop', time: '1m' } },
    // Laser: ASSUMED 20 of each per sheet and a minute of handling per part (from Tempest Tools when known).
    { makes: 'mid-plate', label: 'Laser cut mid plate', uses: { sheet: 0.05 }, work: { by: 'shaun-workshop', time: '1m' } },
    { makes: 'window-retainer', label: 'Laser cut window retainer', uses: { sheet: 0.05 }, work: { by: 'shaun-workshop', time: '1m' } },
  ],

  people: [
    {
      id: 'shaun-home',
      label: 'Shaun (home)',
      around: [
        { days: 'weekdays', from: '06:00', to: '06:45' }, // morning swap-over
        { days: 'weekdays', from: '16:00', to: '20:00' }, // late afternoon to 8 pm
        { days: 'weekends', from: '07:00', to: '20:00' }, // ASSUMED: "keep on top of it fairly well"
      ],
    },
    {
      id: 'shaun-workshop',
      label: 'Shaun (other workshop)',
      around: [{ days: 'weekdays', from: '09:00', to: '10:00' }], // ASSUMED: an hour a day for this job
    },
  ],

  machines: [
    { id: 'h2d-1', label: 'H2D 1', running: { makes: 'upper-housing', left: '7h48m' } },
    { id: 'h2d-2', label: 'H2D 2', running: { makes: 'upper-housing', left: '7h54m' } },
    { id: 'h2d-3', label: 'H2D 3', running: { makes: 'lower-housing', left: '13h15m' } },
    { id: 'h2d-4', label: 'H2D 4', running: { makes: 'lower-housing', left: '1h57m' } },
    { id: 'h2s-1', label: 'H2S 1', running: { makes: 'lower-housing', left: '12h26m' } },
  ],
};

/** The 60 kg of PETG on order, landing a given number of days from now: a scheduled input for `until` or `advance`. */
export function filamentDelivery(daysFromNow: number): { at: number; input: Input } {
  return { at: daysFromNow * 86400, input: { type: 'receive', nodeId: ids.stock('petg'), stocks: { petg: 60000 } } };
}
