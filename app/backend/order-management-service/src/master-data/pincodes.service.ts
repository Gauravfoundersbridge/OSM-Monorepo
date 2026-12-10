import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { containsPattern } from '../common/list';
import { Pincode, PincodeZone } from './entities/pincode.entity';

export const PINCODE_PATTERN = /^[1-9][0-9]{5}$/;

export interface PincodeView {
  pincode: string;
  city: string;
  district: string;
  state: string;
  stateCode: string;
  zone: PincodeZone;
  isMetro: boolean;
  isServiceableHint: boolean;
}

function toView(row: Pincode): PincodeView {
  return {
    pincode: row.pincode,
    city: row.city,
    district: row.district,
    state: row.state,
    stateCode: row.stateCode,
    zone: row.zone,
    isMetro: row.isMetro,
    isServiceableHint: row.isServiceableHint,
  };
}

/**
 * India pincode master lookups (Build Spec 1 §13): address validation and city/state autofill.
 * Platform-wide data: not tenant scoped.
 */
@Injectable()
export class PincodesService {
  constructor(@InjectRepository(Pincode) private readonly pincodes: Repository<Pincode>) {}

  async lookup(raw: string): Promise<PincodeView> {
    const pincode = raw.replace(/\s+/g, '');
    if (!PINCODE_PATTERN.test(pincode))
      throw new BadRequestException('A pincode is 6 digits and does not start with 0.');
    const row = await this.pincodes.findOne({ where: { pincode } });
    if (!row) throw new NotFoundException(`Pincode ${pincode} is not in the pincode master.`);
    return toView(row);
  }

  /** Digits match a pincode prefix; anything else matches city or district. */
  async search(
    term: string | undefined,
    limit = 20,
  ): Promise<{
    items: PincodeView[];
    nextCursor: null;
    total: number;
    facets: Record<string, never>;
  }> {
    const text = (term ?? '').trim();
    const builder = this.pincodes.createQueryBuilder('p');
    if (/^[0-9]{1,6}$/.test(text)) builder.where('p.pincode LIKE :prefix', { prefix: `${text}%` });
    else if (text)
      builder.where('(p.city ILIKE :name OR p.district ILIKE :name)', {
        name: containsPattern(text),
      });
    const rows = await builder.orderBy('p.pincode', 'ASC').limit(limit).getMany();
    return { items: rows.map(toView), nextCursor: null, total: rows.length, facets: {} };
  }
}
