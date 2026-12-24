import 'reflect-metadata';
import { Type, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  validate as validateClass,
} from 'class-validator';
import { CATALOG_MAX_BYTES } from '../../common/constants/limits';
import { AppError } from '../../common/errors/app-error';
import { validationExceptionFactory } from '../../common/errors/validation.exception-factory';
import { Catalog, CatalogProduct } from './catalog.types';

const MAX_IMAGE_BYTES = 1_536_000;
const IMAGE_PATTERN =
  /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const PRICE_PATTERN = /^\d+(\.\d{1,2})?$/;

@ValidatorConstraint({ name: 'catalogImage', async: false })
class CatalogImageConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === undefined) return true;
    if (typeof value !== 'string') return false;
    const match = IMAGE_PATTERN.exec(value);
    if (!match) return false;
    const encoded = match[2];
    const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    const decodedBytes = Math.floor((encoded.length * 3) / 4) - padding;
    return decodedBytes <= MAX_IMAGE_BYTES;
  }

  defaultMessage(): string {
    return 'La imagen debe ser JPEG, PNG o WebP en base64 de hasta 1,5 MB.';
  }
}

@ValidatorConstraint({ name: 'catalogPrice', async: false })
class CatalogPriceConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      typeof value === 'string' &&
      PRICE_PATTERN.test(value) &&
      Number(value) > 0
    );
  }

  defaultMessage(): string {
    return 'El precio debe ser un número positivo con hasta 2 decimales.';
  }
}

export class CatalogProductDto implements CatalogProduct {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  id?: string;

  @IsString()
  @Length(1, 120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @Validate(CatalogPriceConstraint)
  price!: string;

  @IsOptional()
  @IsString()
  @Length(1, 60)
  category?: string;

  @IsOptional()
  @Validate(CatalogImageConstraint)
  image?: string;
}

export class CatalogDto implements Catalog {
  @IsString()
  @Length(1, 120)
  businessName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency = 'USD';

  @IsOptional()
  @Matches(/^\+?[0-9]{7,15}$/)
  contactWhatsapp?: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Length(1, 60, { each: true })
  categories?: string[];

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CatalogProductDto)
  products!: CatalogProductDto[];
}

export async function validate(input: unknown): Promise<CatalogDto> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('VALIDATION_ERROR', {
      details: [{ field: 'request', message: 'Dato inválido.' }],
    });
  }

  const dto = plainToInstance(CatalogDto, input, {
    exposeDefaultValues: true,
  });
  const errors = await validateClass(dto, {
    whitelist: true,
    forbidUnknownValues: true,
  });
  const details =
    errors.length > 0 ? [...validationExceptionFactory(errors).details] : [];

  if (Array.isArray(dto.categories) && Array.isArray(dto.products)) {
    const categories = dto.categories;
    dto.products.forEach((product, index) => {
      const category =
        product &&
        typeof product === 'object' &&
        typeof product.category === 'string'
          ? product.category
          : undefined;
      if (category && !categories.includes(category)) {
        details.push({
          field: `products.${index}.category`,
          message: 'La categoría del producto no existe en categories.',
        });
      }
    });
  }

  if (Buffer.byteLength(JSON.stringify(dto), 'utf8') > CATALOG_MAX_BYTES) {
    details.push({
      field: 'catalog',
      message: 'El catálogo supera el tamaño máximo permitido.',
    });
  }

  if (details.length > 0) {
    throw new AppError('VALIDATION_ERROR', { details });
  }
  return dto;
}
