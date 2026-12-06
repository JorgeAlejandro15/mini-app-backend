import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { OnlyThrottle } from '../../common/http/throttle.decorators';
import { AppError } from '../../common/errors/app-error';
import { DeliveriesService } from './deliveries.service';
import { DeliveryReceipt } from './delivery.types';
import { DeliveryReceiptDto } from './dto/delivery-receipt.dto';

const OCTET_STREAM = 'application/octet-stream';

@ApiTags('deliveries')
@Controller('deliveries')
export class DeliveriesController {
  constructor(private readonly deliveries: DeliveriesService) {}

  @Post()
  @OnlyThrottle('delivery')
  @ApiOperation({
    summary: 'Guarda un archivo cifrado efímero y devuelve un enlace de un uso',
  })
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ApiCreatedResponse({ type: DeliveryReceiptDto })
  @ApiUnsupportedMediaTypeResponse({
    description: 'El cuerpo no es application/octet-stream',
  })
  async create(
    @Body() body: unknown,
    @Headers('content-type') contentType: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<DeliveryReceipt> {
    if (mimeType(contentType) !== OCTET_STREAM) {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', {
        message: 'Envía el archivo cifrado como application/octet-stream.',
      });
    }
    const receipt = await this.deliveries.create(body as Buffer);
    reply.header('Cache-Control', 'no-store');
    return receipt;
  }

  @Get(':id')
  @OnlyThrottle('default')
  @ApiOperation({
    summary: 'Entrega el archivo cifrado una sola vez con el token',
  })
  @ApiHeader({
    name: 'x-delivery-token',
    required: true,
    description: 'Token de un solo uso devuelto al crear la entrega',
  })
  @ApiOkResponse({
    description: 'Ciphertext de la entrega',
    content: {
      [OCTET_STREAM]: { schema: { type: 'string', format: 'binary' } },
    },
  })
  @ApiNotFoundResponse({
    description: 'La entrega no existe o el token no es válido',
  })
  @ApiGoneResponse({ description: 'La entrega caducó o ya se usó' })
  @ApiServiceUnavailableResponse({
    description: 'No se pudo leer o validar la entrega',
  })
  async open(
    @Param('id') id: string,
    @Headers('x-delivery-token') token: string | undefined,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    if (request.method !== 'GET') {
      reply
        .header('Allow', 'GET')
        .header('Cache-Control', 'no-store')
        .code(405)
        .send();
      return;
    }
    const result = await this.deliveries.open(id, token);
    reply
      .header('Cache-Control', 'no-store')
      .type(OCTET_STREAM)
      .send(result.body);
  }
}

function mimeType(contentType: string | undefined): string | undefined {
  return contentType?.split(';')[0]?.trim().toLowerCase();
}
