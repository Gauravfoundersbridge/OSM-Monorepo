import { PermissionArea } from '../auth-scopes/require-permission.decorator';
import { Controller, Get, Param, ParseUUIDPipe, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { OrganisationId } from '../common/organisation-id.decorator';
import { ShippingFilesService } from './shipping-files.service';

/** `GET /v1/shipping/files/:id`: label PDF/ZPL, merged labels, manifest PDF. */
@PermissionArea('oms.shipments.read', 'oms.shipments.read')
@Controller('shipping/files')
export class ShippingFilesController {
  constructor(private readonly files: ShippingFilesService) {}

  @Get(':id')
  async download(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.files.get(organisationId, id);
    res.set({
      'Content-Type': file.contentType,
      'Content-Disposition': `inline; filename="${file.filename.replace(/"/g, '')}"`,
      'Cache-Control': 'private, max-age=300',
    });
    return new StreamableFile(file.content);
  }
}
