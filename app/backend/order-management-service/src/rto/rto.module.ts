import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsModule } from '../settings/settings.module';
import { RtoJobService } from './rto-job.service';
import { RtoController } from './rto.controller';
import { RtoCase } from './rto.entities';
import { RtoService } from './rto.service';

/** RTO tracker (Phase 7, Build Spec 1 §7.3; design note 08). */
@Module({
  imports: [TypeOrmModule.forFeature([RtoCase]), SettingsModule],
  controllers: [RtoController],
  providers: [RtoService, RtoJobService],
  exports: [RtoService],
})
export class RtoModule {}
