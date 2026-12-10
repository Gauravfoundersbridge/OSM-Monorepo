import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/config';
import { FILE_STORE } from './file-store';
import { LocalDiskFileStore } from './local-disk-file-store';

@Global()
@Module({
  providers: [
    {
      provide: FILE_STORE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new LocalDiskFileStore(config.getOrThrow<AppConfig>('app').fileStoreDir),
    },
  ],
  exports: [FILE_STORE],
})
export class FilesModule {}
