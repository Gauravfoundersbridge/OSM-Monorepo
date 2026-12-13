import { Link } from 'react-router-dom';
import { PageHeader } from '../../components';

const LINKS = [
  {
    to: 'locations',
    title: 'Warehouses & locations',
    text: 'Create, edit, clone, open or close locations; default ship-from.',
    spec: '§5.1',
  },
  {
    to: 'zones',
    title: 'Zones',
    text: 'Receiving, QC, bulk, pick, packing, staging, returns, quarantine, damaged.',
    spec: '§5.2',
  },
  {
    to: 'bins',
    title: 'Bins',
    text: 'Zone → aisle → rack → shelf → bin tree, list, bulk create, CSV import, labels.',
    spec: '§5.2',
  },
  {
    to: 'bin-types',
    title: 'Bin types',
    text: 'Dimensions and default capacity by units, volume or weight.',
    spec: '§5.2',
  },
  {
    to: 'reasons',
    title: 'Reason codes & QC checklists',
    text: 'Reasons for adjustments, blocks, holds, overrides; QC steps per item class.',
    spec: '§5.5',
  },
  {
    to: 'thresholds',
    title: 'Thresholds',
    text: 'QC policy, excess tolerance, pack weight tolerance, approval limits, count variance, FEFO.',
    spec: '§5.5',
  },
  {
    to: 'putaway-rules',
    title: 'Put-away rules',
    text: 'Where received stock goes: by item class, category, expiry or size, to a zone or bin.',
    spec: '§6.4',
  },
  {
    to: 'stations',
    title: 'Devices & hardware',
    text: 'Handhelds (health, battery, unsynced scans), stations, label printers and scales.',
    spec: '§14',
  },
  {
    to: 'users',
    title: 'Users & roles',
    text: 'Add people, give them roles at one warehouse or all of them, remove access.',
    spec: 'Addition',
  },
];

/** Setup landing page (task.md §10 Setup). */
export function SetupHomePage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Setup"
        subtitle="Locations, storage layout and the rules the floor works by."
      />
      <div className="wms-grid">
        {LINKS.map((l) => (
          <Link key={l.to} to={`/warehouse/setup/${l.to}`} className="wms-card wms-link-card">
            <h2>{l.title}</h2>
            <p className="wms-muted">{l.text}</p>
            <span className="wms-muted">Spec {l.spec}</span>
          </Link>
        ))}
        <Link to="/warehouse/catalogue/skus" className="wms-card wms-link-card">
          <h2>SKU catalogue</h2>
          <p className="wms-muted">
            Read model of the product master with barcodes, batch flags and stock.
          </p>
          <span className="wms-muted">Spec §6.3</span>
        </Link>
      </div>
    </>
  );
}
