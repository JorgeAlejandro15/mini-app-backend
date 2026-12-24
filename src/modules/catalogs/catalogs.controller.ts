import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { OnlyThrottle } from '../../common/http/throttle.decorators';
import type { PermissionPayload } from '../payments/permission.types';
import { CatalogPermissionGuard } from './catalog-permission.guard';
import { CurrentPermission } from './current-permission.decorator';
import { validate as validateCatalog } from './catalog.dto';
import { CatalogsService } from './catalogs.service';
import { PublishCatalogResponse, PublishedCatalog } from './catalog.types';
import {
  PublishCatalogResponseDto,
  PublishedCatalogResponseDto,
} from './dto/catalog-response.dto';

@ApiTags('catalogs')
@Controller('catalogs')
export class CatalogsController {
  constructor(private readonly catalogs: CatalogsService) {}

  @Post('publish')
  @UseGuards(CatalogPermissionGuard)
  @OnlyThrottle('publish')
  @ApiBearerAuth('permission')
  @ApiOperation({ summary: 'Publica un catálogo con un permiso de pago' })
  @ApiCreatedResponse({ type: PublishCatalogResponseDto })
  @ApiOkResponse({
    description: 'Reintento idempotente del mismo catálogo',
    type: PublishCatalogResponseDto,
  })
  @ApiConflictResponse({
    description: 'Permiso ya usado o solicitud en curso',
  })
  @ApiUnauthorizedResponse({ description: 'Permiso ausente o inválido' })
  @ApiGoneResponse({ description: 'Permiso caducado' })
  @ApiServiceUnavailableResponse({
    description: 'Sin capacidad de almacenamiento o R2 no disponible',
  })
  async publish(
    @Body() input: unknown,
    @CurrentPermission() permission: PermissionPayload,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PublishCatalogResponse> {
    const dto = await validateCatalog(input);
    const result = await this.catalogs.publish(dto, permission);
    reply.status(result.statusCode);
    reply.header('Cache-Control', 'no-store');
    return {
      slug: result.slug,
      publicUrl: result.publicUrl,
      expiresAt: result.expiresAt,
    };
  }

  @Get(':slug')
  @OnlyThrottle('default')
  @ApiOperation({ summary: 'Devuelve un catálogo público vigente' })
  @ApiOkResponse({ type: PublishedCatalogResponseDto })
  @ApiNotFoundResponse({ description: 'El catálogo no existe' })
  @ApiGoneResponse({ description: 'El catálogo caducó' })
  async get(
    @Param('slug') slug: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PublishedCatalog> {
    const catalog = await this.catalogs.getBySlug(slug);
    reply.header('Cache-Control', 'public, max-age=300');
    reply.type('application/json; charset=utf-8');
    return catalog;
  }
}
