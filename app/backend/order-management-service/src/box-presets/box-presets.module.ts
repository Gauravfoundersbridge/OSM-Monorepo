import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BoxPresetsController, ChannelFeeRulesController } from './box-presets.controller';
import { BoxPreset, ChannelFeeRule } from './box-presets.entities';
import { BoxPresetsService } from './box-presets.service';

/** Box presets (§8.8 Packaging) and marketplace fee rules (Phase 9; design note 10). */
@Module({
  imports: [TypeOrmModule.forFeature([BoxPreset, ChannelFeeRule])],
  controllers: [BoxPresetsController, ChannelFeeRulesController],
  providers: [BoxPresetsService],
  exports: [BoxPresetsService, TypeOrmModule],
})
export class BoxPresetsModule {}
