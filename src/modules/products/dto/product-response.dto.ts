import { ApiProperty } from '@nestjs/swagger';

export class ProductResponseDto {
  @ApiProperty({ example: 'calculator' })
  id!: string;

  @ApiProperty({ example: 'Calculadora (60 min)' })
  name!: string;

  @ApiProperty({ example: 'Desbloquea la calculadora durante 60 minutos.' })
  description!: string;

  @ApiProperty({ example: 19 })
  priceCents!: number;

  @ApiProperty({ example: '0.19' })
  price!: string;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ isArray: true, type: Object })
  grants!: object[];
}

export class ProductsResponseDto {
  @ApiProperty({ type: [ProductResponseDto] })
  products!: ProductResponseDto[];
}
