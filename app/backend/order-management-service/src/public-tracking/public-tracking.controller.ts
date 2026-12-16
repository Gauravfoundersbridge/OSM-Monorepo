import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { PublicRateLimitGuard } from './rate-limiter';
import { PublicTrackingService, PublicTrackingView } from './public-tracking.service';

/** No login. `GET /v1/public/track/:slug/:ref` (AWB or order number), 60 requests/min per IP. */
@Controller('public/track')
@UseGuards(PublicRateLimitGuard)
export class PublicTrackingController {
  constructor(private readonly service: PublicTrackingService) {}

  @Get(':slug/:ref')
  track(@Param('slug') slug: string, @Param('ref') ref: string): Promise<PublicTrackingView> {
    return this.service.track(slug, ref);
  }
}
