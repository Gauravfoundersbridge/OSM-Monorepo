import { PermissionArea } from '../auth-scopes/require-permission.decorator';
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
  StreamableFile,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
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
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import type { ChangeActor } from '../orders/status/order-status';
import { InvoicingService } from './invoicing.service';

export class InvoiceListQueryDto {
  @IsOptional() @IsIn(['draft', 'issued', 'cancelled']) status?: 'draft' | 'issued' | 'cancelled';
  @IsOptional() @IsString() @MaxLength(64) q?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsString() @MaxLength(64) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

export class CreateSeriesDto {
  @IsOptional() @IsUUID() locationId?: string;
  @IsString() @MaxLength(15) gstin!: string;
  @IsString() @MaxLength(6) prefix!: string;
}

export class PatchSeriesDto {
  @IsOptional() @IsString() @MaxLength(6) prefix?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

/** Invoice series per GSTIN and financial year (§8.8 Invoicing "series per entity and GSTIN"). */
@PermissionArea('oms.settings.read', 'oms.settings.manage')
@Controller('invoice-series')
export class InvoiceSeriesController {
  constructor(private readonly invoicing: InvoicingService) {}

  @Get()
  list(@OrganisationId() organisationId: string) {
    return this.invoicing.listSeries(organisationId);
  }

  @Post()
  create(@OrganisationId() organisationId: string, @Body() dto: CreateSeriesDto) {
    return this.invoicing.createSeries(organisationId, dto);
  }

  @Patch(':id')
  patch(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PatchSeriesDto,
  ) {
    return this.invoicing.patchSeries(organisationId, id, dto);
  }
}

/** Invoices (§6.6, §5.2 Invoices tab, §11). */
@PermissionArea('oms.invoices.read', 'oms.invoices.issue')
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoicing: InvoicingService) {}

  @Get()
  list(@OrganisationId() organisationId: string, @Query() query: InvoiceListQueryDto) {
    return this.invoicing.list(organisationId, query);
  }

  @Get(':id/pdf')
  @Header('Content-Type', 'application/pdf')
  async pdf(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    const { invoiceNo, content } = await this.invoicing.pdf(organisationId, id);
    return new StreamableFile(content, {
      type: 'application/pdf',
      disposition: `inline; filename="invoice-${invoiceNo.replace(/[^A-Za-z0-9-]/g, '-')}.pdf"`,
    });
  }

  @Get(':id')
  get(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoicing.get(organisationId, id);
  }
}

/** The order's invoices and "Issue invoice" on the order record. */
@PermissionArea('oms.invoices.read', 'oms.invoices.issue')
@Controller('orders')
export class OrderInvoicesController {
  constructor(private readonly invoicing: InvoicingService) {}

  @Get(':id/invoices')
  forOrder(@OrganisationId() organisationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.invoicing.forOrder(organisationId, id);
  }

  @Post(':id/invoice')
  issue(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Actor() actor: ChangeActor,
  ) {
    return this.invoicing.issueForOrder(null, organisationId, id, actor);
  }
}
