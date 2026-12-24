import {
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExcludeEndpoint,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  OnlyThrottle,
  SkipAllThrottle,
} from '../../common/http/throttle.decorators';
import { ConsumeGrantDto } from './dto/consume-grant.dto';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { PermissionVerificationDto } from './dto/permission-verification.dto';
import { VerifyPaymentDto } from './dto/verify-payment.dto';
import { WebhookDto } from './dto/webhook.dto';
import { PaymentsService } from './payments.service';
import { WebhookConcurrencyInterceptor } from './webhook-concurrency.interceptor';
import { WebhookSignatureGuard } from './webhook-signature.guard';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('create')
  @Header('Cache-Control', 'no-store')
  @OnlyThrottle('create')
  @ApiOperation({
    summary: 'Crea una factura de QvaPay con un precio del servidor',
  })
  @ApiCreatedResponse({ description: 'Factura creada' })
  @ApiNotFoundResponse({ description: 'Producto no disponible' })
  @ApiConflictResponse({ description: 'Idempotencia en curso o reutilizada' })
  @ApiServiceUnavailableResponse({
    description: 'Sin capacidad de almacenamiento o pagos no configurados',
  })
  create(
    @Body() dto: CreatePaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payments.create(dto, idempotencyKey);
  }

  @Post('verify')
  @Header('Cache-Control', 'no-store')
  @OnlyThrottle('verify')
  @ApiOperation({ summary: 'Verifica el pago y emite el permiso' })
  @ApiCreatedResponse({ description: 'Pago confirmado' })
  @ApiConflictResponse({
    description: 'Pago pendiente, cancelado, fallido o importe incorrecto',
  })
  @ApiUnauthorizedResponse({ description: 'Referencia incorrecta' })
  verify(@Body() dto: VerifyPaymentDto) {
    return this.payments.verify(dto);
  }

  @Post('permission')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @OnlyThrottle('verify')
  @ApiOperation({
    summary: 'Valida un permiso firmado y devuelve sus grants verificados',
  })
  @ApiOkResponse({ description: 'Permiso válido' })
  @ApiUnauthorizedResponse({ description: 'Permiso inválido o caducado' })
  verifyPermission(@Body() dto: PermissionVerificationDto) {
    return this.payments.verifyPermission(dto.permission);
  }

  @Post('consume')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @OnlyThrottle('verify')
  @ApiOperation({ summary: 'Consume una descarga de un grant pagado' })
  @ApiOkResponse({ description: 'Descarga consumida' })
  @ApiConflictResponse({ description: 'Descargas agotadas' })
  @ApiUnauthorizedResponse({ description: 'Permiso inválido' })
  consume(@Body() dto: ConsumeGrantDto) {
    return this.payments.consume(dto);
  }

  @Post('webhook')
  @Header('Cache-Control', 'no-store')
  @SkipAllThrottle()
  @UseInterceptors(WebhookConcurrencyInterceptor)
  @UseGuards(WebhookSignatureGuard)
  @HttpCode(200)
  @ApiExcludeEndpoint()
  @ApiBearerAuth()
  @ApiOkResponse({ description: 'Evento de QvaPay aceptado' })
  webhook(@Body() dto: WebhookDto) {
    return this.payments.handleWebhook(dto);
  }
}
