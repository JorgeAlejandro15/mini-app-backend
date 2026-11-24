import { ApiProperty } from '@nestjs/swagger';
import type {
  Catalog,
  PublishCatalogResponse,
  PublishedCatalog,
} from '../catalog.types';

export class PublishCatalogResponseDto implements PublishCatalogResponse {
  @ApiProperty({ description: 'Identificador público del catálogo' })
  slug!: string;

  @ApiProperty({ description: 'Enlace público del catálogo' })
  publicUrl!: string;

  @ApiProperty({ description: 'Fecha de caducidad del enlace (ISO 8601)' })
  expiresAt!: string;
}

export class PublishedCatalogResponseDto implements PublishedCatalog {
  @ApiProperty({ description: 'Versión del contrato', enum: [1] })
  schemaVersion!: 1;

  @ApiProperty({ description: 'Identificador público del catálogo' })
  slug!: string;

  @ApiProperty({ description: 'Fecha de publicación (ISO 8601)' })
  publishedAt!: string;

  @ApiProperty({ description: 'Fecha de caducidad del enlace (ISO 8601)' })
  expiresAt!: string;

  @ApiProperty({ type: Object, description: 'Contenido del catálogo' })
  catalog!: Catalog;
}
