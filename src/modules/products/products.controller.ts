import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { formatCents } from '../../common/utils/money';
import { OnlyThrottle } from '../../common/http/throttle.decorators';
import { ProductsResponseDto } from './dto/product-response.dto';
import { ProductsService } from './products.service';

@ApiTags('products')
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @OnlyThrottle('default')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOkResponse({ type: ProductsResponseDto })
  list(): ProductsResponseDto {
    return {
      products: this.products.list().map((product) => ({
        ...product,
        price: formatCents(product.priceCents),
      })),
    };
  }
}
