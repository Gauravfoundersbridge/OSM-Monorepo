import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsModule } from '../settings/settings.module';
import { RiskEvaluation } from './risk-evaluation.entity';
import { RiskService } from './risk.service';

/** Risk scoring (Phase 9; Build Spec 1 §10). Orders imports it; it imports only settings. */
@Module({
  imports: [TypeOrmModule.forFeature([RiskEvaluation]), SettingsModule],
  providers: [RiskService],
  exports: [RiskService],
})
export class RiskModule {}
