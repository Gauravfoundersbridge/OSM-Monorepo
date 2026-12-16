import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { GstinCheck } from './gstin';
import { GstComputation, GstService } from './gst.service';
import { TdsSectionRule } from './rules/tds-rules';
import { GstTcsResult, TcsResult } from './tcs-calculator';
import { TaxRatesService } from './tax-rates.service';
import {
  TdsCertificateView,
  TdsComputation,
  TdsDeductionPage,
  TdsService,
  ThresholdRow,
} from './tds.service';
import {
  CreateGstRegistrationDto,
  CreateTaxRateDto,
  CreateTdsCertificateDto,
  GstComputeDto,
  GstTcsDto,
  ListByEntityQuery,
  ListTaxRatesQuery,
  ListTdsDeductionsQuery,
  RecordTdsDeductionDto,
  ReverseTdsDeductionDto,
  ReviseTaxRateDto,
  SectionsQuery,
  Tcs206C1HDto,
  TdsComputeDto,
  ThresholdsQuery,
  UpdateGstRegistrationDto,
  UpdateTaxRateDto,
  UpdateTaxSettingsDto,
  UpdateTdsCertificateDto,
  ValidateGstinQuery,
} from './tax.dto';
import { GstRegistration, TaxRate, TaxSettings, TdsDeduction } from './tax.entities';

@ApiTags('Books · GST')
@Controller('books/gst')
export class GstController {
  constructor(private readonly gst: GstService) {}

  /** State codes for place of supply (96 = outside India). */
  @Get('states')
  states(): Array<{ code: string; name: string }> {
    return this.gst.states();
  }

  /** Format, state and check-character validation of a GSTIN (no portal call). */
  @Get('validate-gstin')
  validate(@Query() query: ValidateGstinQuery): GstinCheck {
    return this.gst.validateGstin(query.gstin, query.pan);
  }

  /** GST on a document (sale or purchase): tax per line, totals, GSTR-1 table, journal lines. */
  @Post('compute')
  compute(@OrganisationId() org: string, @Body() dto: GstComputeDto): Promise<GstComputation> {
    return this.gst.compute(org, dto);
  }

  @Get('registrations')
  list(
    @OrganisationId() org: string,
    @Query() query: ListByEntityQuery,
  ): Promise<GstRegistration[]> {
    return this.gst.list(org, query.entityId);
  }

  @Get('registrations/:id')
  get(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<GstRegistration> {
    return this.gst.get(org, id);
  }

  @Post('registrations')
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateGstRegistrationDto,
  ): Promise<GstRegistration> {
    return this.gst.create(org, dto, actor);
  }

  @Put('registrations/:id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGstRegistrationDto,
  ): Promise<GstRegistration> {
    return this.gst.update(org, id, dto);
  }
}

@ApiTags('Books · Taxes')
@Controller('books/taxes')
export class TaxRatesController {
  constructor(private readonly rates: TaxRatesService) {}

  /** Rates in force (default today); `all=true` adds old versions and inactive rates. */
  @Get()
  list(@OrganisationId() org: string, @Query() query: ListTaxRatesQuery): Promise<TaxRate[]> {
    return this.rates.list(org, query);
  }

  @Post()
  create(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateTaxRateDto,
  ): Promise<TaxRate> {
    return this.rates.create(org, dto, actor);
  }

  @Put(':id')
  update(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTaxRateDto,
  ): Promise<TaxRate> {
    return this.rates.update(org, id, dto);
  }

  /** Rate change from a date: closes this version and opens a new one. */
  @Post(':id/revise')
  revise(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviseTaxRateDto,
  ): Promise<TaxRate> {
    return this.rates.revise(org, id, dto, actor);
  }
}

@ApiTags('Books · TDS and TCS')
@Controller('books/tds')
export class TdsController {
  constructor(private readonly tds: TdsService) {}

  /** TDS sections with rates and limits in force on a date (the law, from code). */
  @Get('sections')
  sections(@Query() query: SectionsQuery): TdsSectionRule[] {
    return this.tds.sections(query.asOf);
  }

  @Get('settings')
  settings(@OrganisationId() org: string, @Query() query: ListByEntityQuery): Promise<TaxSettings> {
    return this.tds.getSettings(org, query.entityId);
  }

  @Put('settings')
  updateSettings(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: UpdateTaxSettingsDto,
  ): Promise<TaxSettings> {
    return this.tds.updateSettings(org, dto, actor);
  }

  /** What TDS applies to a payment, counting this year's earlier amounts (nothing saved). */
  @Post('compute')
  compute(@OrganisationId() org: string, @Body() dto: TdsComputeDto): Promise<TdsComputation> {
    return this.tds.compute(org, dto);
  }

  @Get('deductions')
  list(
    @OrganisationId() org: string,
    @Query() query: ListTdsDeductionsQuery,
  ): Promise<TdsDeductionPage> {
    return this.tds.list(org, query);
  }

  /** Records a deduction (also below the limit, so it counts towards it). */
  @Post('deductions')
  record(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: RecordTdsDeductionDto,
  ): Promise<TdsDeduction> {
    return this.tds.record(org, dto, actor);
  }

  @Post('deductions/:id/reverse')
  reverse(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseTdsDeductionDto,
  ): Promise<TdsDeduction> {
    return this.tds.reverse(org, id, dto.reason);
  }

  /** Per deductee and section: paid this year against the limit. */
  @Get('thresholds')
  thresholds(
    @OrganisationId() org: string,
    @Query() query: ThresholdsQuery,
  ): Promise<ThresholdRow[]> {
    return this.tds.thresholds(org, query.entityId, query.fy);
  }

  @Get('certificates')
  certificates(
    @OrganisationId() org: string,
    @Query() query: ListByEntityQuery,
  ): Promise<TdsCertificateView[]> {
    return this.tds.listCertificates(org, query.entityId);
  }

  @Post('certificates')
  createCertificate(
    @OrganisationId() org: string,
    @ActorId() actor: string,
    @Body() dto: CreateTdsCertificateDto,
  ): Promise<TdsCertificateView> {
    return this.tds.createCertificate(org, dto, actor);
  }

  @Put('certificates/:id')
  updateCertificate(
    @OrganisationId() org: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTdsCertificateDto,
  ): Promise<TdsCertificateView> {
    return this.tds.updateCertificate(org, id, dto);
  }

  /** TCS under s.206C(1H) on a receipt (not in force from 1 Apr 2025). */
  @Post('tcs/206c1h')
  tcs206C1H(@OrganisationId() org: string, @Body() dto: Tcs206C1HDto): Promise<TcsResult> {
    return this.tds.tcs206C1H(org, dto);
  }

  /** Marketplace GST TCS (s.52) on net taxable sales through the platform. */
  @Post('tcs/gst')
  gstTcs(@Body() dto: GstTcsDto): GstTcsResult {
    return this.tds.gstTcs(dto);
  }
}
