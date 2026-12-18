import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { RequirePermission } from '../common/decorators/access.decorators';
import { RequestCtx } from '../common/decorators/ctx.decorator';
import { Ctx } from '../common/request-context';
import { DispatchService } from './dispatch.service';
import {
  CloseManifestDto,
  ClosePackageDto,
  CreateManifestDto,
  CreatePackageDto,
  DispatchLogQuery,
  DispatchScanDto,
  ExceptionsQuery,
  ListManifestsQuery,
  ListPackagesQuery,
  ListPackQueueQuery,
  LocationQuery,
  OverrideWeightDto,
  PackageBoxDto,
  PackageLabelDto,
  PackagePhotoDto,
  PackageWeightDto,
  PackItemDto,
  PutBackDto,
  SignatureDto,
  UnpackDto,
} from './packing.dto';
import { PackingService } from './packing.service';

/** P8 outbound II (task.md §8.4): pack queue, packages, unpack, manifests, dispatch. */
@Controller('wms')
export class PackingController {
  constructor(
    private readonly packing: PackingService,
    private readonly dispatch: DispatchService,
  ) {}

  // ---------------------------------------------------------------- pack queue
  @Get('pack-queue')
  @RequirePermission('wms.read')
  queue(@RequestCtx() ctx: Ctx, @Query() q: ListPackQueueQuery) {
    return this.packing.queue(ctx, q);
  }

  @Get('pack-queue/:orderId')
  @RequirePermission('wms.read')
  session(@RequestCtx() ctx: Ctx, @Param('orderId') orderId: string) {
    return this.packing.session(ctx, orderId);
  }

  @Get('unpack-queue')
  @RequirePermission('wms.read')
  unpackQueue(@RequestCtx() ctx: Ctx, @Query() q: LocationQuery) {
    return this.packing.unpackQueue(ctx, q.location_id);
  }

  @Post('outbound/orders/:orderId/put-back')
  @RequirePermission('wms.packing.unpack')
  putBack(@RequestCtx() ctx: Ctx, @Param('orderId') orderId: string, @Body() dto: PutBackDto) {
    return this.packing.putBack(ctx, orderId, dto);
  }

  @Get('packing/weight-flags')
  @RequirePermission('wms.read')
  weightFlags(@RequestCtx() ctx: Ctx, @Query() q: LocationQuery) {
    return this.packing.weightFlags(ctx, q.location_id);
  }

  @Post('packing/weight-flags/:skuId/clear')
  @RequirePermission('wms.setup.manage')
  clearWeightFlag(@RequestCtx() ctx: Ctx, @Param('skuId', ParseUUIDPipe) skuId: string) {
    return this.packing.clearWeightFlag(ctx, skuId);
  }

  // ---------------------------------------------------------------- packages
  @Get('packages')
  @RequirePermission('wms.read')
  listPackages(@RequestCtx() ctx: Ctx, @Query() q: ListPackagesQuery) {
    return this.packing.list(ctx, q);
  }

  @Get('packages/:id')
  @RequirePermission('wms.read')
  getPackage(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.packing.get(ctx, id);
  }

  @Post('packages')
  @RequirePermission('wms.packing.execute')
  createPackage(@RequestCtx() ctx: Ctx, @Body() dto: CreatePackageDto) {
    return this.packing.create(ctx, dto);
  }

  @Post('packages/:id/items')
  @RequirePermission('wms.packing.execute')
  addItem(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackItemDto,
  ) {
    return this.packing.addItem(ctx, id, dto);
  }

  @Delete('packages/:id/items/:itemId')
  @RequirePermission('wms.packing.execute')
  removeItem(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.packing.removeItem(ctx, id, itemId);
  }

  @Post('packages/:id/box')
  @RequirePermission('wms.packing.execute')
  setBox(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackageBoxDto,
  ) {
    return this.packing.setBox(ctx, id, dto);
  }

  @Post('packages/:id/weight')
  @RequirePermission('wms.packing.execute')
  weigh(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackageWeightDto,
  ) {
    return this.packing.weigh(ctx, id, dto);
  }

  @Post('packages/:id/override-weight')
  @RequirePermission('wms.packing.override_weight')
  overrideWeight(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OverrideWeightDto,
  ) {
    return this.packing.overrideWeight(ctx, id, dto);
  }

  @Post('packages/:id/photo')
  @RequirePermission('wms.packing.execute')
  photo(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackagePhotoDto,
  ) {
    return this.packing.addPhoto(ctx, id, dto.fileId);
  }

  @Post('packages/:id/label')
  @RequirePermission('wms.packing.execute')
  label(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PackageLabelDto,
  ) {
    return this.packing.label(ctx, id, dto);
  }

  @Post('packages/:id/close')
  @RequirePermission('wms.packing.execute')
  closePackage(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ClosePackageDto,
  ) {
    return this.packing.close(ctx, id, dto);
  }

  @Post('packages/:id/unpack')
  @RequirePermission('wms.packing.unpack')
  unpack(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UnpackDto) {
    return this.packing.unpack(ctx, id, dto);
  }

  // ---------------------------------------------------------------- manifests and dispatch
  @Get('manifests')
  @RequirePermission('wms.read')
  listManifests(@RequestCtx() ctx: Ctx, @Query() q: ListManifestsQuery) {
    return this.dispatch.list(ctx, q);
  }

  @Get('manifests/:id')
  @RequirePermission('wms.read')
  getManifest(@RequestCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    return this.dispatch.get(ctx, id);
  }

  @Post('manifests')
  @RequirePermission('wms.dispatch.scan')
  openManifest(@RequestCtx() ctx: Ctx, @Body() dto: CreateManifestDto) {
    return this.dispatch.open(ctx, dto);
  }

  @Post('manifests/:id/close')
  @RequirePermission('wms.dispatch.close')
  closeManifest(
    @RequestCtx() ctx: Ctx,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseManifestDto,
  ) {
    return this.dispatch.close(ctx, id, dto);
  }

  @Get('dispatch/couriers')
  @RequirePermission('wms.read')
  couriers(@RequestCtx() ctx: Ctx, @Query() q: LocationQuery) {
    return this.dispatch.couriers(ctx, q.location_id ?? '');
  }

  @Post('dispatch/scan')
  @RequirePermission('wms.dispatch.scan')
  scan(@RequestCtx() ctx: Ctx, @Body() dto: DispatchScanDto) {
    return this.dispatch.scan(ctx, dto);
  }

  @Post('dispatch/:manifestId/signature')
  @RequirePermission('wms.dispatch.scan')
  signature(
    @RequestCtx() ctx: Ctx,
    @Param('manifestId', ParseUUIDPipe) manifestId: string,
    @Body() dto: SignatureDto,
  ) {
    return this.dispatch.signature(ctx, manifestId, dto);
  }

  @Get('dispatch/log')
  @RequirePermission('wms.read')
  log(@RequestCtx() ctx: Ctx, @Query() q: DispatchLogQuery) {
    return this.dispatch.log(ctx, q);
  }

  @Get('dispatch/exceptions')
  @RequirePermission('wms.read')
  exceptions(@RequestCtx() ctx: Ctx, @Query() q: ExceptionsQuery) {
    return this.dispatch.exceptions(ctx, q);
  }

  @Post('dispatch/exceptions/run')
  @RequirePermission('wms.dispatch.close')
  runExceptions(@RequestCtx() ctx: Ctx) {
    return this.dispatch.flagExceptions(ctx);
  }
}
