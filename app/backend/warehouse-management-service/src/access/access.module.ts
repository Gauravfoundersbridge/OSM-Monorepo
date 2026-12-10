import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessService } from './access.service';
import { UserLocationScope } from './entities/user-location-scope.entity';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([UserLocationScope])],
  providers: [AccessService],
  exports: [AccessService],
})
export class AccessModule {}
