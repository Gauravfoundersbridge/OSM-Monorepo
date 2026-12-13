import { Module } from '@nestjs/common';
import { UsersController, UsersService } from './users';

/** Users and roles admin (`/wms/users`): who works where, with which role. */
@Module({
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
