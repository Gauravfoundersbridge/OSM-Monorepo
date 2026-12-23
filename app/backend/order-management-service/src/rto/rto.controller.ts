import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Desk, DeskActor } from '../common/desk-actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { RTO_TABS, RtoService } from './rto.service';

export class RtoListQueryDto {
  @IsOptional() @IsIn(RTO_TABS) tab?: string;
  @IsOptional() @IsUUID() courierAccountId?: string;
  @IsOptional() @IsString() @MaxLength(40) reason?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsString() @MaxLength(64) q?: string;
  @IsOptional() @IsString() @MaxLength(64) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class RtoReceiveDto {
  @IsIn(['restock', 'scrap', 'missing']) disposition!: 'restock' | 'scrap' | 'missing';
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsUUID() locationId?: string;
}

/** RTO tracker (Build Spec 1 §7.3 `/oms/returns/rto`; design note 08). */
@PermissionArea('oms.shipments.read', 'oms.shipments.manual_outcome')
@Controller('returns/rto')
export class RtoController {
  constructor(private readonly rto: RtoService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Query() query: RtoListQueryDto) {
    return this.rto.list(organisationId, query);
  }

  @Get('summary')
  summary(@OrganisationId() organisationId: string) {
    return this.rto.summary(organisationId);
  }

  @Post('backfill')
  async backfill(@OrganisationId() organisationId: string) {
    return { opened: await this.rto.backfill(organisationId) };
  }

  @Get(':id')
  record(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.rto.record(organisationId, id);
  }

  /** WMS stand-in until `wms.rto.received` arrives. */
  @Post(':id/receive')
  receive(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RtoReceiveDto,
    @Desk() actor: DeskActor,
  ) {
    return this.rto.receive(organisationId, id, dto, actor);
  }

  @Post(':id/raise-claim')
  raiseClaim(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Desk() actor: DeskActor,
  ) {
    return this.rto.raiseClaim(organisationId, id, actor);
  }
}
