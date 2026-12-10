import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { Response } from 'express';
import { RequirePermission } from '../../common/decorators/access.decorators';
import { RequestCtx } from '../../common/decorators/ctx.decorator';
import { Ctx } from '../../common/request-context';
import {
  BinLabelsDto,
  BlockBinDto,
  BulkCreateBinsDto,
  CreateBinDto,
  ImportBinsDto,
  ListBinsQuery,
  UpdateBinDto,
} from './bins.dto';
import { BinsService } from './bins.service';

class TreeQuery {
  @IsUUID() location_id!: string;
}

@Controller('wms/bins')
export class BinsController {
  constructor(private readonly bins: BinsService) {}

  @Get()
  @RequirePermission('wms.read')
  list(@RequestCtx() ctx: Ctx, @Query() query: ListBinsQuery) {
    return this.bins.list(ctx, query);
  }

  @Get('tree')
  @RequirePermission('wms.read')
  tree(@RequestCtx() ctx: Ctx, @Query() query: TreeQuery) {
    return this.bins.tree(ctx, query.location_id);
  }

  @Get(':id')
  @RequirePermission('wms.read')
  get(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.bins.get(ctx, id);
  }

  @Post()
  @RequirePermission('wms.setup.manage')
  create(@RequestCtx() ctx: Ctx, @Body() dto: CreateBinDto) {
    return this.bins.create(ctx, dto);
  }

  @Post('bulk-create')
  @RequirePermission('wms.setup.manage')
  bulkCreate(@RequestCtx() ctx: Ctx, @Body() dto: BulkCreateBinsDto) {
    return this.bins.bulkCreate(ctx, dto);
  }

  @Post('import')
  @RequirePermission('wms.setup.manage')
  import(@RequestCtx() ctx: Ctx, @Body() dto: ImportBinsDto) {
    return this.bins.importCsv(ctx, dto);
  }

  @Post('labels')
  @RequirePermission('wms.read')
  @Header('Cache-Control', 'no-store')
  async labels(
    @RequestCtx() ctx: Ctx,
    @Body() dto: BinLabelsDto,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.bins.labels(ctx, dto);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('X-Label-Count', String(result.count));
    res.send(result.body);
  }

  @Patch(':id')
  @RequirePermission('wms.setup.manage')
  update(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBinDto,
  ) {
    return this.bins.update(ctx, id, dto);
  }

  @Post(':id/block')
  @RequirePermission('wms.setup.manage')
  block(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: BlockBinDto) {
    return this.bins.setBlocked(ctx, id, true, dto);
  }

  @Post(':id/unblock')
  @RequirePermission('wms.setup.manage')
  unblock(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BlockBinDto,
  ) {
    return this.bins.setBlocked(ctx, id, false, dto);
  }
}
