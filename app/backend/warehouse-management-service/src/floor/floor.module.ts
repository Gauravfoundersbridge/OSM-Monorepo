import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserLocationScope } from '../access/entities/user-location-scope.entity';
import { InboundModule } from '../inbound/inbound.module';
import { InventoryModule } from '../inventory/inventory.module';
import { OutboundModule } from '../outbound/outbound.module';
import { CountsModule } from '../counts/counts.module';
import { ReturnsModule } from '../returns/returns.module';
import { SetupModule } from '../setup/setup.module';
import { DevicesController } from './devices/devices.controller';
import { DevicesService } from './devices/devices.service';
import { BoxPreset } from './entities/box-preset.entity';
import { FloorDevice } from './entities/floor-device.entity';
import { Printer } from './entities/printer.entity';
import { Scale } from './entities/scale.entity';
import { Station } from './entities/station.entity';
import { FloorAuthGuard } from './floor-auth.guard';
import { FloorAuthService } from './floor-auth.service';
import { FloorRateLimiter } from './floor-rate-limiter';
import { FloorController } from './floor.controller';
import { HardwareController } from './hardware/hardware.controller';
import { HardwareService } from './hardware/hardware.service';
import { FloorSessionService } from './session/floor-session.service';
import { FloorUsersController, FloorUsersService } from './users/floor-users';
import { FloorSyncService } from './work/floor-sync.service';
import { FloorWorkService } from './work/floor-work.service';
import { WorkWebController } from './work/work-web.controller';

/**
 * P6 — stations, devices and the floor app API. `FloorAuthGuard` is exported so the
 * platform-level ServiceAuthGuard can hand `/floor/*` requests to it.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Printer, Scale, BoxPreset, Station, FloorDevice, UserLocationScope]),
    SetupModule,
    InboundModule,
    InventoryModule,
    OutboundModule,
    CountsModule,
    ReturnsModule,
  ],
  controllers: [
    HardwareController,
    DevicesController,
    FloorUsersController,
    FloorController,
    WorkWebController,
  ],
  providers: [
    HardwareService,
    DevicesService,
    FloorUsersService,
    FloorAuthService,
    FloorSessionService,
    FloorAuthGuard,
    FloorRateLimiter,
    FloorWorkService,
    FloorSyncService,
  ],
  exports: [FloorAuthGuard, FloorAuthService, DevicesService],
})
export class FloorModule {}
