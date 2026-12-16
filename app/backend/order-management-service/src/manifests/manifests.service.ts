import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  ListResult,
  clampLimit,
  countFacet,
  fetchCursorPage,
  parseSort,
  SortField,
} from '../common/list';
import { CourierAccount } from '../couriers/courier-account.entity';
import { findProvider } from '../couriers/providers';
import { Location } from '../master-data/entities/location.entity';
import { Order } from '../orders/entities/order.entity';
import { todayIst } from '../rate-cards/rate-cards.service';
import { CourierAdapterRegistry } from '../shipping/adapters/courier-adapter.registry';
import { manifestPdf } from '../shipping/labels/label';
import { CONTENT_TYPES, ShippingFilesService } from '../shipping/shipping-files.service';
import { Manifest, ManifestItem, ManifestStatus } from '../shipments/entities/manifest.entity';
import { Shipment, ShipmentPackage } from '../shipments/entities/shipment.entity';
import { ShipmentActor, transitionShipment } from '../shipments/shipment-status';
import { ShipmentListItem } from '../shipments/shipment-views';
import { ShipmentsService } from '../shipments/shipments.service';
import { CreateManifestDto, ListManifestsQuery } from './manifests.dto';

/** Hours after closing by which the courier's pickup scan is expected (§6.4: cut-off + 4 h). */
export const MANIFEST_PICKUP_GRACE_HOURS = 4;

export interface ManifestRow {
  id: string;
  manifestNo: string;
  locationId: string;
  locationName: string | null;
  courierAccountId: string;
  courierLabel: string | null;
  pickupDate: string;
  status: ManifestStatus;
  shipmentCount: number;
  closedAt: Date | null;
  closedBy: string | null;
  pickupId: string | null;
  documentFileId: string | null;
  courierManifestId: string | null;
  createdAt: Date;
  overdue: boolean;
}

export function isOverdue(m: Pick<Manifest, 'status' | 'closedAt'>, now = new Date()): boolean {
  return (
    m.status === 'closed' &&
    !!m.closedAt &&
    now.getTime() - m.closedAt.getTime() > MANIFEST_PICKUP_GRACE_HOURS * 3_600_000
  );
}

const SORTS: Record<string, SortField<Manifest>> = {
  createdAt: {
    expression: 'm.created_at',
    type: 'timestamptz',
    value: (m) => m.createdAt.toISOString(),
  },
  pickupDate: { expression: 'm.pickup_date', type: 'date', value: (m) => m.pickupDate },
};

/**
 * Manifests (P3, Build Spec 1 §6.4): one open manifest per location, courier account and pickup
 * date; closing it creates the courier manifest through the adapter, stores the PDF and marks the
 * shipments manifested.
 */
@Injectable()
export class ManifestsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Manifest) private readonly manifests: Repository<Manifest>,
    @InjectRepository(ManifestItem) private readonly items: Repository<ManifestItem>,
    @InjectRepository(Shipment) private readonly shipmentRepo: Repository<Shipment>,
    @InjectRepository(CourierAccount) private readonly accounts: Repository<CourierAccount>,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    private readonly shipments: ShipmentsService,
    private readonly adapters: CourierAdapterRegistry,
    private readonly files: ShippingFilesService,
  ) {}

  async list(organisationId: string, q: ListManifestsQuery): Promise<ListResult<ManifestRow>> {
    const base = () => {
      const b = this.manifests
        .createQueryBuilder('m')
        .where('m.organisation_id = :organisationId', { organisationId });
      if (q.locationId) b.andWhere('m.location_id = :locationId', { locationId: q.locationId });
      if (q.courierAccountId)
        b.andWhere('m.courier_account_id = :cid', { cid: q.courierAccountId });
      if (q.pickupDate) b.andWhere('m.pickup_date = :pd', { pd: q.pickupDate });
      if (q.q) b.andWhere('m.manifest_no ILIKE :q', { q: `%${q.q.replace(/[\\%_]/g, '')}%` });
      return b;
    };
    const facet = await countFacet(base(), 'm.status');
    const filtered = base();
    if (q.tab && q.tab !== 'all') filtered.andWhere('m.status = :status', { status: q.tab });
    const total = await filtered.clone().getCount();
    const page = await fetchCursorPage(filtered, parseSort(q.sort, SORTS, '-createdAt'), {
      cursor: q.cursor,
      limit: clampLimit(q.limit),
      idColumn: 'm.id',
    });
    const all = Object.values(facet).reduce((a, b) => a + b, 0);
    return {
      items: await this.rows(organisationId, page.items),
      nextCursor: page.nextCursor,
      total,
      facets: {
        tabs: {
          all,
          open: facet.open ?? 0,
          closed: facet.closed ?? 0,
          picked_up: facet.picked_up ?? 0,
          partial: facet.partial ?? 0,
        },
      },
    };
  }

  private async rows(organisationId: string, list: Manifest[]): Promise<ManifestRow[]> {
    if (!list.length) return [];
    const [locations, accounts] = await Promise.all([
      this.locations.find({
        where: { organisationId, id: In([...new Set(list.map((m) => m.locationId))]) },
      }),
      this.accounts.find({
        where: { organisationId, id: In([...new Set(list.map((m) => m.courierAccountId))]) },
      }),
    ]);
    const loc = new Map(locations.map((l) => [l.id, l.name]));
    const acc = new Map(accounts.map((a) => [a.id, a.label]));
    return list.map((m) => ({
      id: m.id,
      manifestNo: m.manifestNo,
      locationId: m.locationId,
      locationName: loc.get(m.locationId) ?? null,
      courierAccountId: m.courierAccountId,
      courierLabel: acc.get(m.courierAccountId) ?? null,
      pickupDate: m.pickupDate,
      status: m.status,
      shipmentCount: m.shipmentCount,
      closedAt: m.closedAt,
      closedBy: m.closedBy,
      pickupId: m.pickupId,
      documentFileId: m.documentFileId,
      courierManifestId: m.courierManifestId,
      createdAt: m.createdAt,
      overdue: isOverdue(m),
    }));
  }

  private async load(organisationId: string, id: string): Promise<Manifest> {
    const m = await this.manifests.findOne({ where: { id, organisationId } });
    if (!m) throw new NotFoundException('Manifest not found.');
    return m;
  }

  async get(
    organisationId: string,
    id: string,
  ): Promise<ManifestRow & { shipments: ShipmentListItem[] }> {
    const m = await this.load(organisationId, id);
    const [row] = await this.rows(organisationId, [m]);
    const links = await this.items.find({ where: { manifestId: id, organisationId } });
    const rows = links.length
      ? await this.shipmentRepo.find({
          where: { organisationId, id: In(links.map((l) => l.shipmentId)) },
          order: { createdAt: 'ASC' },
        })
      : [];
    return { ...row, shipments: await this.shipments.toListItems(organisationId, rows) };
  }

  /** The open manifest for location + courier + date, created when missing. */
  async openFor(organisationId: string, dto: CreateManifestDto) {
    const [location, account] = await Promise.all([
      this.locations.findOne({ where: { id: dto.locationId, organisationId } }),
      this.accounts.findOne({ where: { id: dto.courierAccountId, organisationId } }),
    ]);
    if (!location) throw new NotFoundException('Location not found.');
    if (!account) throw new NotFoundException('Courier account not found.');
    const pickupDate = dto.pickupDate ?? todayIst();
    const existing = await this.manifests.findOne({
      where: {
        organisationId,
        locationId: location.id,
        courierAccountId: account.id,
        pickupDate,
        status: 'open',
      },
    });
    if (existing) return existing;
    const [{ no }] = await this.dataSource.query(`SELECT nextval('manifest_no_seq')::text AS no`);
    try {
      return await this.manifests.save(
        this.manifests.create({
          organisationId,
          manifestNo: `MF-${no}`,
          locationId: location.id,
          courierAccountId: account.id,
          pickupDate,
          status: 'open',
          shipmentCount: 0,
        }),
      );
    } catch {
      // Lost a race on the one-open-manifest index: use the winner's.
      const winner = await this.manifests.findOne({
        where: {
          organisationId,
          locationId: location.id,
          courierAccountId: account.id,
          pickupDate,
          status: 'open',
        },
      });
      if (!winner) throw new ConflictException('Could not open a manifest; try again.');
      return winner;
    }
  }

  async create(organisationId: string, dto: CreateManifestDto) {
    const m = await this.openFor(organisationId, dto);
    return this.get(organisationId, m.id);
  }

  async addItems(organisationId: string, id: string, shipmentIds: string[]) {
    const m = await this.load(organisationId, id);
    if (m.status !== 'open')
      throw new ConflictException(`Manifest ${m.manifestNo} is ${m.status}; open a new one.`);
    const list = await this.shipmentRepo.find({ where: { organisationId, id: In(shipmentIds) } });
    if (list.length !== new Set(shipmentIds).size)
      throw new NotFoundException('Some shipments were not found.');
    for (const s of list) {
      if (s.status !== 'label_generated')
        throw new ConflictException(
          `${s.shipmentNo} is ${s.status.replace(/_/g, ' ')}; only shipments with a label and not yet manifested can be added.`,
        );
      if (s.shipFromLocationId !== m.locationId || s.courierAccountId !== m.courierAccountId)
        throw new BadRequestException(
          `${s.shipmentNo} ships from another location or with another courier.`,
        );
      if (s.manifestId && s.manifestId !== m.id)
        throw new ConflictException(`${s.shipmentNo} is already on another manifest.`);
    }
    await this.dataSource.transaction(async (manager) => {
      for (const s of list) {
        if (s.manifestId === m.id) continue;
        await manager.insert(ManifestItem, {
          manifestId: m.id,
          shipmentId: s.id,
          organisationId,
          scannedAt: null,
        });
        await manager.update(Shipment, { id: s.id, organisationId }, { manifestId: m.id });
      }
      await manager.query(
        `UPDATE manifests SET shipment_count = (SELECT COUNT(*) FROM manifest_items WHERE manifest_id = $1), updated_at = now() WHERE id = $1`,
        [m.id],
      );
    });
    return this.get(organisationId, id);
  }

  async removeItem(organisationId: string, id: string, shipmentId: string) {
    const m = await this.load(organisationId, id);
    if (m.status !== 'open')
      throw new ConflictException(`Manifest ${m.manifestNo} is ${m.status}; it cannot change.`);
    await this.dataSource.transaction(async (manager) => {
      const removed = await manager.delete(ManifestItem, {
        manifestId: id,
        shipmentId,
        organisationId,
      });
      if (!removed.affected) throw new NotFoundException('That shipment is not on this manifest.');
      await manager.update(Shipment, { id: shipmentId, organisationId }, { manifestId: null });
      await manager.query(
        `UPDATE manifests SET shipment_count = (SELECT COUNT(*) FROM manifest_items WHERE manifest_id = $1), updated_at = now() WHERE id = $1`,
        [id],
      );
    });
    return this.get(organisationId, id);
  }

  async close(organisationId: string, id: string, actor: ShipmentActor) {
    const m = await this.load(organisationId, id);
    if (m.status !== 'open')
      throw new ConflictException(`Manifest ${m.manifestNo} is already ${m.status}.`);
    const links = await this.items.find({ where: { manifestId: id, organisationId } });
    if (!links.length)
      throw new ConflictException('Add at least one shipment before closing the manifest.');
    const shipments = await this.shipmentRepo.find({
      where: { organisationId, id: In(links.map((l) => l.shipmentId)) },
    });
    const [account, location] = await Promise.all([
      this.accounts.findOneOrFail({ where: { id: m.courierAccountId, organisationId } }),
      this.locations.findOneOrFail({ where: { id: m.locationId, organisationId } }),
    ]);
    const pickupLocationName =
      account.registeredLocations.find((r) => r.locationId === location.id)?.courierCode ??
      location.code;
    let courierManifestId: string | null;
    try {
      const adapter = await this.adapters.forAccount(account);
      ({ courierManifestId } = await adapter.createManifest(account, {
        manifestNo: m.manifestNo,
        pickupLocationName,
        awbs: shipments.map((s) => s.awb).filter((a): a is string => !!a),
      }));
    } catch (error) {
      throw new BadGatewayException(
        `The courier did not accept the manifest: ${(error as Error).message}`,
      );
    }

    const orders = await this.dataSource.manager.find(Order, {
      where: { organisationId, id: In([...new Set(shipments.map((s) => s.orderId))]) },
      select: ['id', 'orderNo'],
    });
    const orderNo = new Map(orders.map((o) => [o.id, o.orderNo]));
    const pkgCounts = await this.dataSource.manager
      .createQueryBuilder(ShipmentPackage, 'p')
      .select('p.shipment_id', 'id')
      .addSelect('COUNT(*)::int', 'n')
      .where('p.shipment_id IN (:...ids)', { ids: shipments.map((s) => s.id) })
      .groupBy('p.shipment_id')
      .getRawMany<{ id: string; n: number }>();
    const pkg = new Map(pkgCounts.map((r) => [r.id, Number(r.n)]));
    const closedAt = new Date();
    const pdf = manifestPdf({
      manifestNo: m.manifestNo,
      courierName: findProvider(account.provider)?.name ?? account.label,
      locationName: location.name,
      locationAddress: `${location.address.line1}, ${location.address.city}, ${location.address.state} ${location.pincode}`,
      pickupDate: m.pickupDate,
      closedAt,
      rows: shipments.map((s) => ({
        awb: s.awb ?? '-',
        orderNo: orderNo.get(s.orderId) ?? '-',
        destination: `${s.destinationCity ?? ''} ${s.destinationPincode}`.trim(),
        paymentMode: s.paymentMode,
        codAmountPaise: s.codAmountPaise,
        weightG: s.packedWeightG ?? s.declaredWeightG,
        packages: pkg.get(s.id) ?? 1,
      })),
    });

    await this.dataSource.transaction(async (manager) => {
      const documentFileId = await this.files.save(
        organisationId,
        {
          kind: 'manifest_pdf',
          contentType: CONTENT_TYPES.pdf,
          filename: `manifest-${m.manifestNo}.pdf`,
          content: pdf,
        },
        manager,
      );
      await manager.update(
        Manifest,
        { id, organisationId },
        {
          status: 'closed',
          closedAt,
          closedBy: actor.by ?? null,
          courierManifestId,
          documentFileId,
          shipmentCount: shipments.length,
        },
      );
      for (const s of shipments) {
        const fresh = await manager.findOneOrFail(Shipment, {
          where: { id: s.id, organisationId },
        });
        if (fresh.status === 'label_generated')
          await transitionShipment(manager, fresh, 'manifest', {
            actor,
            note: `Manifest ${m.manifestNo} closed`,
          });
      }
    });
    return this.get(organisationId, id);
  }

  async document(organisationId: string, id: string) {
    const m = await this.load(organisationId, id);
    if (!m.documentFileId)
      throw new NotFoundException('The manifest document exists once the manifest is closed.');
    return this.files.get(organisationId, m.documentFileId);
  }

  /** Bulk "add to manifest": each shipment into today's open manifest for its location + courier. */
  async addToOpenManifests(organisationId: string, ids: string[]) {
    const results: { id: string; ok: boolean; error?: string }[] = [];
    const list = await this.shipmentRepo.find({ where: { organisationId, id: In(ids) } });
    const byId = new Map(list.map((s) => [s.id, s]));
    for (const id of ids) {
      const s = byId.get(id);
      try {
        if (!s) throw new NotFoundException('Shipment not found.');
        const m = await this.openFor(organisationId, {
          locationId: s.shipFromLocationId,
          courierAccountId: s.courierAccountId,
        });
        await this.addItems(organisationId, m.id, [id]);
        results.push({ id, ok: true });
      } catch (error) {
        results.push({ id, ok: false, error: (error as Error).message });
      }
    }
    return results;
  }
}
