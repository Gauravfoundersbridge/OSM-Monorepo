import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { actorFromScopes } from './actor-from-scopes';
import { UserLocationScope } from './entities/user-location-scope.entity';
import { WmsActor } from './wms-actor';

@Injectable()
export class AccessService {
  constructor(
    @InjectRepository(UserLocationScope) private readonly scopes: Repository<UserLocationScope>,
  ) {}

  async resolveActor(organisationId: string, employeeCode: string): Promise<WmsActor | null> {
    const rows = await this.scopes.find({ where: { organisationId, employeeCode } });
    return actorFromScopes(rows);
  }

  /** Demo users for the dev user switcher (no PIN hashes; `pinHash` is select: false). */
  listUsers(organisationId: string): Promise<UserLocationScope[]> {
    return this.scopes.find({
      where: { organisationId, isActive: true },
      order: { employeeCode: 'ASC' },
    });
  }
}
