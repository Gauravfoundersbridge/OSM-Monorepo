import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { Actor } from '../common/actor.decorator';
import { OrganisationId } from '../common/organisation-id.decorator';
import { RiskService } from '../risk/risk.service';
import { OrdersService } from './orders.service';
import type { ChangeActor } from './status/order-status';

export class ConfirmationReplyDto {
  @IsIn(['confirm', 'cancel']) reply!: 'confirm' | 'cancel';
  @IsOptional()
  @IsIn(['whatsapp', 'call', 'sms', 'email'])
  channel?: 'whatsapp' | 'call' | 'sms' | 'email';
}

const ID = ':id([0-9a-fA-F-]{36})';

/** Risk and confirmation (Build Spec 1 §10, §11 `GET /orders/{id}/risk`; Phase 9). */
@PermissionArea('oms.orders.read', 'oms.orders.confirm')
@Controller('orders')
export class OrderRiskController {
  constructor(
    private readonly orders: OrdersService,
    private readonly risk: RiskService,
  ) {}

  @Get(`${ID}/risk`)
  view(@OrganisationId() org: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.risk.view(org, id);
  }

  @Post(`${ID}/risk/evaluate`)
  @HttpCode(200)
  evaluate(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Actor() actor: ChangeActor,
  ) {
    return this.orders.reEvaluateRisk(org, id, actor);
  }

  /** Customer's WhatsApp button (via notification-service) or the desk's call result. */
  @Post(`${ID}/confirmation-reply`)
  @HttpCode(200)
  reply(
    @OrganisationId() org: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ConfirmationReplyDto,
    @Actor() actor: ChangeActor,
  ) {
    return this.orders.confirmationReply(org, id, dto.reply, dto.channel ?? 'whatsapp', actor);
  }
}
