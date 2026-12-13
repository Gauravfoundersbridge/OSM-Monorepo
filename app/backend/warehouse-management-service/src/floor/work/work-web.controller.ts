import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { Ctx, assertLocationInScope } from '../../common/request-context';
import { LookupQuery, PrintDto } from './floor-work.dto';
import { FloorWorkService } from './floor-work.service';

export class WebLookupQuery extends LookupQuery {
  @IsUUID() location_id!: string;
}

export class WebPrintDto extends PrintDto {
  @IsUUID() locationId!: string;
}

/** The same Lookup and label printing for the web app (Lookup screen, label buttons). */
@Controller('wms')
export class WorkWebController {
  constructor(private readonly work: FloorWorkService) {}

  @Get('lookup')
  @RequirePermission('wms.read')
  lookup(@RequestCtx() ctx: Ctx, @Query() q: WebLookupQuery) {
    assertLocationInScope(ctx, q.location_id);
    return this.work.lookup(ctx.organisationId, q.location_id, q.code);
  }

  @Post('labels/print')
  @HttpCode(200)
  @RequirePermission('wms.read')
  print(@RequestCtx() ctx: Ctx, @Body() dto: WebPrintDto) {
    assertLocationInScope(ctx, dto.locationId);
    const { locationId, ...rest } = dto;
    return this.work.print(ctx, locationId, rest as PrintDto, null);
  }
}
