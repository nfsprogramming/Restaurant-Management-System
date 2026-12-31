import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SupplyCard } from './CommandCenterPage';
import type { SupplySection } from '../../api/command-center-types';

/**
 * SupplyCard (Novelty 6 surface on the Command Center).
 *
 * The fixture mirrors the live `/api/v1/command-center?section=supply`
 * payload captured on 2026-10-04 (real capability declarations) with a
 * representative subset so the counts stay readable. The invariant under
 * test: supported and withheld capabilities are never mixed, withheld ones
 * always carry their missing entities, and integrity findings are labelled
 * as observations.
 */
const supply: SupplySection = {
  status: 'NOT_SUPPORTED',
  supportedCapabilities: [
    {
      capability: 'menu_demand_analytics',
      reason: 'Delivered by Novelty 5 from real OrderItem/Order rows: units, orders, revenue ex-GST.',
    },
    {
      capability: 'menu_listing_signal',
      reason: 'MenuItem.available exposes whether a dish is currently listed.',
    },
  ],
  unsupportedCapabilities: [
    {
      capability: 'stock_balance',
      missingEntities: ['InventoryItem', 'StockMovement'],
      reason: 'No inventory item or stock movement ledger exists, so no stock quantity can be read.',
    },
    {
      capability: 'waste_analytics',
      missingEntities: ['WasteRecord'],
      reason: 'No waste records exist. Waste is not inferred from unsold food.',
    },
    {
      capability: 'reorder_intelligence',
      missingEntities: ['InventoryItem', 'ReorderPoint', 'Purchase'],
      reason: 'No stock and no reorder point exist.',
    },
  ],
  listingWithoutDemand: [],
  integrityFindings: [
    {
      finding: 'order_item_without_menu_link',
      detail: 'Order lines whose menu item was deleted, so their demand cannot be attributed',
      count: 0,
      severity: 'OK',
      examples: [],
    },
    {
      finding: 'subtotal_mismatch',
      detail: 'Order lines where subtotal <> quantity x item price',
      count: 2,
      severity: 'WARN',
      examples: ['order 18 / line 3'],
    },
  ],
  note: 'No inventory, recipe, stock-movement, waste, expiry, purchase or supplier data exists in this system. No inventory metric is computed and none is estimated.',
};

describe('SupplyCard', () => {
  it('shows the support status and the no-inventory note verbatim', () => {
    render(<SupplyCard supply={supply} />);

    const chip = screen.getByText(/Support status/).parentElement;
    expect(chip?.textContent).toContain('not supported');
    expect(screen.getByText(supply.note)).toBeTruthy();
  });

  it('lists supported capabilities with their reasons', () => {
    render(<SupplyCard supply={supply} />);

    const supportedGroup = screen.getByText('Supported').closest('div') as HTMLElement;
    expect(supportedGroup).toBeTruthy();
    expect(supportedGroup.textContent).toContain('menu_demand_analytics');
    expect(supportedGroup.textContent).toContain(supply.supportedCapabilities[0]!.reason);
    expect(supportedGroup.textContent).toContain('menu_listing_signal');
  });

  it('withholds unsupported capabilities behind the declaration count, each with missing entities', () => {
    render(<SupplyCard supply={supply} />);

    const summary = screen.getByText(
      `${supply.unsupportedCapabilities.length} capability declarations withheld`,
    );
    const group = summary.closest('details') as HTMLElement;
    expect(group).toBeTruthy();

    for (const capability of supply.unsupportedCapabilities) {
      expect(group.textContent).toContain(capability.capability);
      expect(group.textContent).toContain(capability.reason);
      expect(group.textContent).toContain(`(missing: ${capability.missingEntities.join(', ')})`);
    }
  });

  it('never mixes withheld capabilities into the Supported group', () => {
    render(<SupplyCard supply={supply} />);

    const supportedGroup = screen.getByText('Supported').closest('div') as HTMLElement;
    for (const capability of supply.unsupportedCapabilities) {
      expect(supportedGroup.textContent).not.toContain(capability.capability);
    }
    // And the supported ones never appear inside the withheld details.
    const summary = screen.getByText(
      `${supply.unsupportedCapabilities.length} capability declarations withheld`,
    );
    const withheld = summary.closest('details') as HTMLElement;
    for (const capability of supply.supportedCapabilities) {
      expect(withheld.textContent).not.toContain(capability.capability);
    }
  });

  it('renders integrity findings as count-labelled observations', () => {
    render(<SupplyCard supply={supply} />);

    const summary = screen.getByText(
      `${supply.integrityFindings.length} data-integrity finding(s)`,
    );
    const group = summary.closest('details') as HTMLElement;
    expect(group).toBeTruthy();
    for (const finding of supply.integrityFindings) {
      expect(group.textContent).toContain(finding.finding);
      expect(group.textContent).toContain(`(${finding.severity}, ${finding.count})`);
      expect(group.textContent).toContain(finding.detail);
    }
  });

  it('declares an empty withheld list but omits the findings section when there is nothing to report', () => {
    const empty: SupplySection = {
      ...supply,
      unsupportedCapabilities: [],
      integrityFindings: [],
    };
    render(<SupplyCard supply={empty} />);

    expect(screen.getByText('Supported')).toBeTruthy();
    // An empty withheld list is still disclosed (0 is a fact, not a gap)…
    expect(screen.getByText('0 capability declarations withheld')).toBeTruthy();
    // …while findings with zero entries are not rendered as a section.
    expect(screen.queryByText(/\d+ data-integrity finding\(s\)/)).toBeNull();
  });
});
