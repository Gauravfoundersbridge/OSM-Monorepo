import { ApiTags } from '@nestjs/swagger';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ActorId, OrganisationId } from '../common/organisation-id.decorator';
import { LegalEntity } from './legal-entity.entity';
import { CreateLegalEntityDto } from './legal-entities.dto';
import { CreatedLegalEntity, LegalEntitiesService } from './legal-entities.service';

@ApiTags('Books · Legal entities')
@Controller('books/entities')
export class LegalEntitiesController {
  constructor(private readonly entities: LegalEntitiesService) {}

  @Post()
  create(
    @OrganisationId() organisationId: string,
    @ActorId() actor: string,
    @Body() dto: CreateLegalEntityDto,
  ): Promise<CreatedLegalEntity> {
    return this.entities.create(organisationId, dto, actor);
  }

  @Get()
  list(@OrganisationId() organisationId: string): Promise<LegalEntity[]> {
    return this.entities.list(organisationId);
  }

  @Get(':id')
  get(
    @OrganisationId() organisationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<LegalEntity> {
    return this.entities.get(organisationId, id);
  }
}
